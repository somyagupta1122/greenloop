import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createBackend } from "./databaseHarness.mjs";

test("material search requests notify relevant providers and share passports privately", async () => {
  const directory = mkdtempSync(join(tmpdir(), "greenloop-material-search-"));
  const server = createBackend({ dataDir: directory });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const client = () => {
    let cookie = "";
    return async (path, method = "GET", data, expected = 200) => {
      const response = await fetch(`${base}${path}`, {
        method,
        headers: {
          "Content-Type": "application/json",
          "X-GreenLoop-Client": "web",
          ...(cookie ? { Cookie: cookie } : {}),
        },
        body: data === undefined ? undefined : JSON.stringify(data),
      });
      if (response.headers.get("set-cookie")) cookie = response.headers.get("set-cookie").split(";")[0];
      const body = await response.json();
      assert.equal(response.status, expected, `${method} ${path}: ${JSON.stringify(body)}`);
      return body;
    };
  };
  const receiver = client();
  const provider = client();
  const unrelatedProvider = client();
  const action = (request, name, args) => request("/actions", "POST", { action: name, args });

  try {
    await receiver("/auth/register", "POST", { email: "search-receiver@example.com", password: "password123" }, 201);
    await receiver("/profile", "PATCH", { workspaces: ["receiver"], activeWorkspace: "receiver", location: "Delhi" });
    await provider("/auth/register", "POST", { email: "search-provider@example.com", password: "password123", name: "Delhi Supplier" }, 201);
    await provider("/profile", "PATCH", { workspaces: ["provider"], activeWorkspace: "provider", location: "Delhi", organization: "Delhi Supplier" });
    await unrelatedProvider("/auth/register", "POST", { email: "other-provider@example.com", password: "password123" }, 201);
    await unrelatedProvider("/profile", "PATCH", { workspaces: ["provider"], activeWorkspace: "provider", location: "Mumbai" });

    const project = (await action(provider, "addProjectAction", [{
      name: "Delhi stockyard",
      location: "Delhi",
      status: "active",
    }])).result;
    const passportResponse = await provider("/passport", "POST", {
      passport: {
        projectId: project.id,
        type: "steel",
        name: "Structural Steel",
        quantityT: 12,
        quantityRangeT: [12, 12],
        condition: "good",
        grade: "A",
        confidence: 1,
        pricePerT: 42000,
        evidence: [],
      },
      providerAnswers: { materialType: "steel", surveyNotes: "Provider-confirmed stock" },
    }, 201);
    const passportId = passportResponse.passport.id;
    await provider(`/passport/${encodeURIComponent(passportId)}/publish`, "POST", { mode: "negotiate" });

    const firstRequest = (await action(receiver, "createMaterialSearchRequestAction", [{
      query: "structural steel",
      location: "Delhi",
      materialType: "steel",
    }])).result;
    const duplicateRequest = (await action(receiver, "createMaterialSearchRequestAction", [{
      query: "Structural Steel",
      location: "DELHI",
      materialType: "steel",
    }])).result;
    assert.equal(firstRequest.id, duplicateRequest.id, "equivalent active searches should not create duplicate requests");

    const providerDataset = (await provider("/dataset")).dataset;
    assert.ok(providerDataset.demands.some((demand) => demand.id === firstRequest.id));
    assert.ok(providerDataset.events.some((event) => event.kind === "material_request.created" && event.subjectIds.includes(firstRequest.id)));
    const unrelatedDataset = (await unrelatedProvider("/dataset")).dataset;
    assert.ok(!unrelatedDataset.demands.some((demand) => demand.id === firstRequest.id));
    assert.ok(!unrelatedDataset.events.some((event) => event.subjectIds.includes(firstRequest.id)));

    const shareResult = await action(provider, "shareMaterialRequestPassportAction", [firstRequest.id, passportId]);
    assert.equal(shareResult.result, true);
    const receiverDataset = (await receiver("/dataset")).dataset;
    const receiverRequest = receiverDataset.demands.find((demand) => demand.id === firstRequest.id);
    assert.ok(receiverRequest);
    assert.equal(receiverRequest.status, "MATCHED", "demand status should update to MATCHED after passport is shared");
    assert.deepEqual(receiverRequest.responses.map((response) => response.passportId), [passportId]);
    assert.ok(receiverRequest.responses.every((response) => !("providerId" in response)), "provider account IDs must not be exposed");
    assert.ok(receiverDataset.materials.some((material) => material.id === passportId));
    assert.ok(receiverDataset.events.some((event) =>
      event.kind === "material_request.passport_shared" &&
      event.subjectIds.includes(firstRequest.id) &&
      event.subjectIds.includes(passportId)
    ));

    await unrelatedProvider("/actions", "POST", {
      action: "shareMaterialRequestPassportAction",
      args: [firstRequest.id, passportId],
    }, 403);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    rmSync(directory, { recursive: true, force: true });
  }
});
