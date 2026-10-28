import { randomUUID } from 'node:crypto';
import { choice, date, number, requireThat, text } from '../validation.mjs';

const MAX_MESSAGES = 40;
const TYPE_ALIASES = [
  ['concrete', ['concrete', 'aggregate', 'rubble', 'cement']],
  ['brick', ['brick', 'bricks', 'masonry']],
  ['steel', ['steel', 'metal', 'rebar', 'beam']],
  ['timber', ['timber', 'wood', 'lumber']],
  ['plasterboard', ['plasterboard', 'gypsum', 'drywall']],
  ['glass', ['glass', 'glazing']],
];

const normalize = value => String(value ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const formatDate = value => value ? String(value).slice(0, 10) : 'Not set';
const labelFor = value => value ? value.replace(/\b\w/g, character => character.toUpperCase()) : 'Not set';
const isConfirm = value => /^(confirm|confirmed|yes|yep|publish|create|save|apply|do it|go ahead)$/i.test(value.trim());
const isCancel = value => /^(cancel|stop|reset|abort|never mind|nevermind)$/i.test(value.trim());

function providerGuard(user) {
  requireThat(user?.id && user?.email, 'Please sign in to continue.', 401);
  requireThat(Array.isArray(user.workspaces) && user.workspaces.includes('provider'), 'Enable the Provider workspace to use the assistant.', 403);
  requireThat(user.activeWorkspace === 'provider', 'Switch to your Provider workspace to continue.', 403);
}

function detectType(value) {
  const normalized = normalize(value);
  for (const [type, words] of TYPE_ALIASES) {
    if (words.some(word => new RegExp(`\\b${word}\\b`, 'i').test(normalized))) return type;
  }
  const explicit = value.match(/\b(?:material|type)\s*[:\-]?\s*([a-z][a-z0-9 /-]{1,38})/i);
  return explicit ? normalize(explicit[1]) : null;
}

function parseQuantity(value) {
  const match = value.match(/\b(\d+(?:\.\d+)?)\s*(?:t|ton|tons|tonne|tonnes)\b/i);
  if (!match) return null;
  const quantity = Number(match[1]);
  return Number.isFinite(quantity) && quantity > 0 ? quantity : null;
}

function parsePrice(value) {
  const explicit = value.match(/\b(?:price|rate|asking)\s*(?:of|is|at|:)?\s*(?:₹|rs\.?|inr)?\s*([\d,]+(?:\.\d+)?)/i);
  const currency = value.match(/(?:₹|rs\.?|inr)\s*([\d,]+(?:\.\d+)?)/i);
  const raw = explicit?.[1] ?? currency?.[1];
  const price = raw ? Number(raw.replace(/,/g, '')) : null;
  return Number.isFinite(price) && price > 0 ? price : null;
}

function parseGrade(value) {
  const match = value.match(/\bgrade\s*([abc])\b/i) ?? value.match(/\b([abc])\s*grade\b/i);
  return match ? match[1].toUpperCase() : null;
}

function parseCondition(value) {
  const match = value.match(/\b(good|fair|poor)\b/i);
  return match ? match[1].toLowerCase() : null;
}

function parseLocation(value) {
  const explicit = value.match(/\blocation\s*[:\-]\s*([^,;]+)/i);
  if (explicit) return explicit[1].trim().slice(0, 250);
  const match = value.match(/\b(?:in|at|from)\s+([A-Za-z][A-Za-z .'-]{1,50}?)(?=\s*(?:,|;|$|\b(?:available|grade|condition|price|for|project|with)\b))/i);
  if (!match) return null;
  const candidate = match[1].trim();
  if (/\b(?:condition|grade|price|project|listing|tonnes?|tons?)\b/i.test(candidate)) return null;
  return candidate.slice(0, 250);
}

function parseAvailableFrom(value, now = new Date()) {
  const explicit = value.match(/\b(?:available\s*)?from\s*[:\-]?\s*(\d{4}-\d{2}-\d{2})\b/i) ?? value.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (explicit) {
    try { return date(explicit[1]); } catch { return null; }
  }
  if (/\b(?:available\s*)?now\b/i.test(value)) return 'now';
  if (/\btomorrow\b/i.test(value)) {
    const next = new Date(now);
    next.setDate(next.getDate() + 1);
    return next.toISOString().slice(0, 10);
  }
  if (/\bnext week\b/i.test(value)) {
    const next = new Date(now);
    next.setDate(next.getDate() + 7);
    return next.toISOString().slice(0, 10);
  }
  return null;
}

function parseListingId(value) {
  return value.match(/\bMP-\d+\b/i)?.[0]?.toUpperCase() ?? null;
}

function parseProject(value, projects) {
  const id = value.match(/\bPR-\d+\b/i)?.[0]?.toUpperCase();
  if (id) {
    const matches = projects.filter(project => project.id.toUpperCase() === id);
    return matches.length ? { projectId: matches[0].id } : null;
  }
  const named = value.match(/\bnew\s+project\s*[:\-]\s*(.+)$/i);
  if (named) return { newProjectName: named[1].trim().slice(0, 250) };
  const explicit = value.match(/\bproject\s*(?:id|name)?\s*[:\-]?\s*([^,;]+)/i);
  if (!explicit) return null;
  const wanted = normalize(explicit[1]);
  if (!wanted || wanted === 'new') return null;
  const match = projects.find(project => normalize(project.name) === wanted)
    ?? projects.find(project => normalize(project.name).includes(wanted) || wanted.includes(normalize(project.name)));
  return match ? { projectId: match.id } : null;
}

function mergeFields(draft, value, projects) {
  const type = detectType(value);
  const quantityT = parseQuantity(value);
  const pricePerT = parsePrice(value);
  const grade = parseGrade(value);
  const condition = parseCondition(value);
  const location = parseLocation(value);
  const availableFrom = parseAvailableFrom(value);
  const project = parseProject(value, projects);
  if (type) draft.materialType = type;
  if (quantityT != null) draft.quantityT = quantityT;
  if (pricePerT != null) { draft.pricePerT = pricePerT; draft.priceAsked = true; }
  if (grade) draft.grade = grade;
  if (condition) draft.condition = condition;
  if (location) draft.location = location;
  if (availableFrom === 'now') { draft.availableFrom = null; draft.availableFromAsked = true; }
  else if (availableFrom) { draft.availableFrom = availableFrom; draft.availableFromAsked = true; }
  if (project) Object.assign(draft, project);
  return draft;
}

function message(role, body, at = new Date().toISOString()) {
  return { id: randomUUID(), role, body, at };
}

function emptyState() {
  return { intent: 'idle', step: 'idle', draft: null, targetId: null, pendingStatus: null, messages: [] };
}

function publicDraft(draft) {
  if (!draft) return null;
  return {
    materialType: draft.materialType ?? null,
    quantityT: draft.quantityT ?? null,
    grade: draft.grade ?? null,
    condition: draft.condition ?? null,
    location: draft.location ?? null,
    projectId: draft.projectId ?? null,
    newProjectName: draft.newProjectName ?? null,
    availableFrom: draft.availableFrom ?? null,
    availableFromAsked: Boolean(draft.availableFromAsked),
    pricePerT: draft.pricePerT ?? null,
    priceAsked: Boolean(draft.priceAsked),
  };
}

function previewFor(draft, projects, user) {
  const project = projects.find(item => item.id === draft.projectId);
  const warnings = [];
  if (!draft.pricePerT) warnings.push('No asking price is set. Buyers will see “Price on request”; use the Smart Price Advisor or enter a price.');
  if (draft.newProjectName) warnings.push(`A new project “${draft.newProjectName}” will be created in ${draft.location}.`);
  if (!draft.availableFrom) warnings.push('No availability date is set; the listing will be available immediately.');
  return {
    kind: 'create',
    title: 'Publish material listing',
    fields: [
      { label: 'Material', value: labelFor(draft.materialType) },
      { label: 'Quantity', value: `${draft.quantityT} t` },
      { label: 'Grade', value: draft.grade },
      { label: 'Condition', value: labelFor(draft.condition) },
      { label: 'Location', value: draft.location },
      { label: 'Project', value: project ? `${project.name} (${project.id})` : draft.newProjectName ? `${draft.newProjectName} (new project)` : 'Not set' },
      { label: 'Available from', value: formatDate(draft.availableFrom) },
      { label: 'Asking price', value: draft.pricePerT ? `₹${draft.pricePerT.toLocaleString('en-IN')}/t` : 'Price on request' },
    ],
    warnings,
    confirmLabel: 'Confirm and publish',
    note: 'Nothing is written to the database until you confirm this preview.',
    owner: user.organization || user.name || user.email,
  };
}

function editPreview(material, draft, changes) {
  return {
    kind: 'edit',
    title: `Update ${material.id}`,
    fields: [
      { label: 'Material', value: labelFor(draft.materialType) },
      { label: 'Quantity', value: `${draft.quantityT} t` },
      { label: 'Grade', value: draft.grade },
      { label: 'Condition', value: labelFor(draft.condition) },
      { label: 'Asking price', value: draft.pricePerT ? `₹${draft.pricePerT.toLocaleString('en-IN')}/t` : 'Price on request' },
      { label: 'Available from', value: formatDate(draft.availableFrom) },
    ],
    warnings: changes.length ? [] : ['Change at least one field before confirming.'],
    changes,
    confirmLabel: 'Confirm changes',
    note: 'The server still enforces ownership and order-linked edit restrictions.',
  };
}

function statusPreview(material, status) {
  return {
    kind: 'status',
    title: `${status === 'published' ? 'Publish' : status === 'draft' ? 'Move to draft' : status === 'paused' ? 'Pause' : 'Archive'} ${material.id}`,
    fields: [
      { label: 'Listing', value: `${material.id} · ${material.type} · ${material.quantityT} t` },
      { label: 'Current status', value: material.listingStatus ?? 'published' },
      { label: 'New status', value: status },
    ],
    warnings: status === 'archived' ? ['Archived listings are removed from the active marketplace.'] : [],
    confirmLabel: `Confirm ${status}`,
    note: 'This changes marketplace visibility only; the passport and its history remain intact.',
  };
}

export function createProviderAssistantService({ sessionModel, datasetModel, actionService, run = operation => operation() }) {
  const owns = (id, user) => datasetModel.ownerId(id) === user.id;

  const ownListings = (dataset, user) => dataset.materials
    .filter(material => owns(material.id, user) && !material.archivedAt)
    .map(material => {
      const project = dataset.projects.find(item => item.id === material.projectId);
      return {
        id: material.id,
        type: material.type,
        quantityT: material.quantityT,
        pricePerT: material.pricePerT ?? null,
        grade: material.grade,
        condition: material.condition,
        listingStatus: material.listingStatus ?? 'published',
        project: project?.name ?? material.projectId,
        location: project?.location ?? null,
        url: `/app/materials/${encodeURIComponent(material.id)}`,
      };
    });

  const listingText = (listings) => listings.length
    ? listings.slice(0, 10).map(item => `• **${item.id}** — ${item.quantityT} t ${labelFor(item.type)}, Grade ${item.grade}, ${labelFor(item.condition)}, ${item.pricePerT ? `₹${item.pricePerT.toLocaleString('en-IN')}/t` : 'price on request'} · ${item.listingStatus}${item.location ? ` · ${item.location}` : ''}`).join('\n')
    : 'You do not have any active material listings yet.';

  const askNext = (draft, projects) => {
    if (!draft.materialType) return 'What material are you listing? For example: concrete, steel, brick, timber, plasterboard, glass, or a custom material name.';
    if (!draft.quantityT) return `How many tonnes of ${draft.materialType} are available?`;
    if (!draft.grade) return 'What quality grade is it? Reply A, B, or C.';
    if (!draft.condition) return 'What is the physical condition? Reply good, fair, or poor.';
    if (!draft.location) return 'Where is the material located? Reply with the site or city.';
    if (!draft.projectId && !draft.newProjectName) {
      return projects.length
        ? `Which project should this listing belong to? Reply with a project ID/name, or say “new project: <name>”. Available: ${projects.slice(0, 6).map(project => `${project.id} ${project.name}`).join(' · ')}`
        : 'You have no projects yet. What should the new project be called? Reply “new project: <name>”.';
    }
    if (!draft.availableFromAsked) return 'When is it available? Reply with a date (YYYY-MM-DD), “now”, “tomorrow”, or “next week”.';
    if (!draft.priceAsked) return 'What asking price do you want in ₹ per tonne? Reply with a number, or “skip” to leave it as price on request.';
    return null;
  };

  const startCreate = (value, projects, user) => {
    const draft = { listingStatus: 'published', availableFromAsked: false, priceAsked: false };
    mergeFields(draft, value, projects);
    const missing = askNext(draft, projects);
    return {
      intent: 'create',
      step: missing ? 'collecting' : 'confirm',
      draft,
      targetId: null,
      pendingStatus: null,
      reply: missing || `I have enough to prepare a preview for ${user.organization || user.name}. Review it before publishing.`,
      preview: missing ? null : previewFor(draft, projects, user),
    };
  };

  const startEdit = (value, dataset, projects, user) => {
    const listings = ownListings(dataset, user);
    const explicitId = parseListingId(value);
    let material = explicitId ? dataset.materials.find(item => item.id === explicitId && owns(item.id, user) && !item.archivedAt) : null;
    if (!material) {
      const wanted = normalize(value.replace(/\b(edit|update|change|listing|price|quantity|grade|condition|available|material)\b/gi, ' '));
      material = wanted.length >= 2
        ? listings.map(item => dataset.materials.find(candidate => candidate.id === item.id)).find(candidate => candidate && normalize(candidate.type).includes(wanted))
        : null;
    }
    if (!material) {
      return {
        intent: 'edit',
        step: 'select',
        draft: null,
        targetId: null,
        reply: `Which listing do you want to edit? Reply with its ID.\n\n${listingText(listings)}`,
      };
    }
    const draft = {
      materialType: material.type,
      quantityT: material.quantityT,
      grade: material.grade,
      condition: material.condition,
      location: dataset.projects.find(project => project.id === material.projectId)?.location ?? '',
      projectId: material.projectId,
      availableFrom: material.availableFrom ?? null,
      availableFromAsked: true,
      pricePerT: material.pricePerT ?? null,
      priceAsked: true,
      listingStatus: material.listingStatus ?? 'published',
    };
    mergeFields(draft, value, projects);
    return {
      intent: 'edit',
      step: 'confirm',
      draft,
      targetId: material.id,
      pendingStatus: null,
      reply: `Review the updated terms for ${material.id}. I will not save anything until you confirm.`,
      preview: editPreview(material, draft, ['Fields updated from your message']),
    };
  };

  const startManage = (value, dataset, user) => {
    const explicitId = parseListingId(value);
    const status = /\barchive\b/i.test(value) ? 'archived' : /\bpause|unpublish\b/i.test(value) ? 'paused' : /\bdraft\b/i.test(value) ? 'draft' : /\bpublish|relist|active\b/i.test(value) ? 'published' : null;
    const listings = ownListings(dataset, user);
    if (!explicitId || !status) {
      return { intent: 'manage', step: 'select', draft: null, targetId: null, reply: `Tell me the listing ID and the new status (published, paused, draft, or archived).\n\n${listingText(listings)}` };
    }
    const material = dataset.materials.find(item => item.id === explicitId && owns(item.id, user) && !item.archivedAt);
    if (!material) return { intent: 'manage', step: 'select', draft: null, targetId: null, reply: `I could not find one of your listings with ID ${explicitId}.` };
    return { intent: 'manage', step: 'confirm', draft: null, targetId: material.id, pendingStatus: status, reply: `Review this visibility change for ${material.id}.`, preview: statusPreview(material, status) };
  };

  const executeCreate = async (user, state) => {
    const draft = state.draft;
    const result = await run(() => {
      let projectId = draft.projectId;
      if (!projectId && draft.newProjectName) {
        const project = actionService.execute(user, 'addProjectAction', [{ name: draft.newProjectName, location: draft.location, status: 'active' }]).result;
        projectId = project.id;
      }
      const input = {
        projectId,
        type: draft.materialType,
        quantityT: draft.quantityT,
        quantityRangeT: [draft.quantityT, draft.quantityT],
        condition: draft.condition,
        grade: draft.grade,
        confidence: 0.5,
        surveyNotes: 'Created through the Provider Assistant; estimate confidence has not been surveyed yet.',
        evidence: [],
        listingStatus: 'published',
        ...(draft.pricePerT ? { pricePerT: draft.pricePerT } : {}),
        ...(draft.availableFrom ? { availableFrom: draft.availableFrom } : {}),
      };
      return { listing: actionService.execute(user, 'addMaterialAction', [input]).result, projectId };
    });
    state.intent = 'idle';
    state.step = 'idle';
    state.draft = null;
    state.targetId = null;
    state.pendingStatus = null;
    return result;
  };

  const executeEdit = async (user, state, dataset) => {
    const material = dataset.materials.find(item => item.id === state.targetId && owns(item.id, user) && !item.archivedAt);
    requireThat(material, 'Listing not found.', 404);
    const draft = state.draft;
    const input = {
      type: draft.materialType,
      quantityT: draft.quantityT,
      condition: draft.condition,
      grade: draft.grade,
      surveyNotes: material.surveyNotes ?? '',
      pricePerT: draft.pricePerT ?? null,
      availableFrom: draft.availableFrom ?? null,
    };
    await run(() => actionService.execute(user, 'updateMaterialAction', [material.id, input]));
    state.intent = 'idle';
    state.step = 'idle';
    state.draft = null;
    state.targetId = null;
    return material.id;
  };

  const executeManage = async (user, state) => {
    const status = state.pendingStatus;
    await run(() => actionService.execute(user, 'setMaterialListingStatusAction', [state.targetId, status]));
    const id = state.targetId;
    state.intent = 'idle';
    state.step = 'idle';
    state.draft = null;
    state.targetId = null;
    state.pendingStatus = null;
    return { id, status };
  };

  return {
    async message(user, input) {
      providerGuard(user);
      requireThat(input && typeof input === 'object' && !Array.isArray(input), 'Invalid assistant input.', 400);
      const body = text(input.message, 'message', 2000);
      let session = input.sessionId ? await sessionModel.load(user.id, text(input.sessionId, 'session ID', 100)) : undefined;
      if (!session) session = await sessionModel.create(user.id, emptyState());
      const state = { ...emptyState(), ...(session.state ?? {}) };
      state.messages = Array.isArray(state.messages) ? state.messages.slice(-MAX_MESSAGES) : [];
      state.messages.push(message('user', body));

      let replyText = '';
      let preview = null;
      let listings;
      let createdListing;
      let projects = [];
      try {
        const dataset = await run(() => datasetModel.load());
        projects = dataset.projects.filter(project => owns(project.id, user));
        const lower = body.toLowerCase().trim();
        if (isCancel(lower)) {
          Object.assign(state, emptyState());
          replyText = 'Conversation reset. What would you like to do next?';
        } else if (state.intent === 'create') {
          const projectsForUser = projects;
          if (state.step === 'confirm') {
            if (isConfirm(lower)) {
              const executed = await executeCreate(user, state);
              createdListing = executed.listing;
              replyText = `Published **${createdListing.id}** — ${createdListing.quantityT} t of ${createdListing.type}${createdListing.pricePerT ? ` at ₹${createdListing.pricePerT.toLocaleString('en-IN')}/t` : ' with price on request'}. The listing is now persisted in your provider inventory.`;
            } else {
              replyText = 'Nothing has been published yet. Reply “confirm” to publish this preview, or “cancel” to discard it.';
              preview = previewFor(state.draft, projectsForUser, user);
            }
          } else {
            const available = parseAvailableFrom(body);
            mergeFields(state.draft, body, projectsForUser);
            if (available === 'now') {
              state.draft.availableFrom = null;
              state.draft.availableFromAsked = true;
            } else if (available) {
              state.draft.availableFrom = available;
              state.draft.availableFromAsked = true;
            }
            if (!state.draft.priceAsked && /^\s*skip\s*$/i.test(body)) state.draft.priceAsked = true;
            const missing = askNext(state.draft, projectsForUser);
            if (missing) {
              state.step = 'collecting';
              replyText = missing;
            } else {
              state.step = 'confirm';
              replyText = 'Here is the listing preview. Nothing is saved until you confirm.';
              preview = previewFor(state.draft, projectsForUser, user);
            }
          }
        } else if (state.intent === 'edit') {
          if (!state.targetId) {
            const next = startEdit(body, dataset, projects, user);
            Object.assign(state, next);
            replyText = next.reply;
            preview = next.preview ?? null;
          } else if (state.step === 'confirm' && isConfirm(lower)) {
            const id = await executeEdit(user, state, dataset);
            replyText = `Saved the updated terms for **${id}**. The server revalidated ownership and order restrictions.`;
          } else {
            const material = dataset.materials.find(item => item.id === state.targetId);
            requireThat(material, 'Listing not found.', 404);
            mergeFields(state.draft, body, projects);
            state.step = 'confirm';
            replyText = `Updated draft for ${material.id}. Review the changes before I save them.`;
            preview = editPreview(material, state.draft, ['Fields updated from your message']);
          }
        } else if (state.intent === 'manage') {
          if (state.step === 'confirm' && isConfirm(lower)) {
            const updated = await executeManage(user, state);
            replyText = `Updated visibility for **${updated.id}** to ${updated.status}.`;
          } else {
            const next = startManage(body, dataset, user);
            Object.assign(state, next);
            replyText = next.reply;
            preview = next.preview ?? null;
          }
        } else if (/\b(create|add|new|publish|list)\b.*\b(listing|material)\b|\b(listing|material)\b.*\b(create|add|new|publish)\b/i.test(body)) {
          const next = startCreate(body, projects, user);
          Object.assign(state, next);
          replyText = next.reply;
          preview = next.preview ?? null;
        } else if (/\b(edit|update|change)\b/i.test(body)) {
          const next = startEdit(body, dataset, projects, user);
          Object.assign(state, next);
          replyText = next.reply;
          preview = next.preview ?? null;
        } else if (/\b(pause|unpublish|archive|publish|relist|draft)\b/i.test(body)) {
          const next = startManage(body, dataset, user);
          Object.assign(state, next);
          replyText = next.reply;
          preview = next.preview ?? null;
        } else if (/\b(show|view|list|what|inventory|my)\b.*\b(listing|material|inventory)\b/i.test(body) || /\bmy listings\b/i.test(body)) {
          listings = ownListings(dataset, user);
          replyText = `Here are your current listings:\n\n${listingText(listings)}`;
        } else if (/\b(help|what can you do|guide|capabilities)\b/i.test(body)) {
          replyText = 'I can create, edit, view, pause, publish, or archive your material listings. Try “Create a 10 tonne Grade A concrete listing in Delhi” or “Show my listings”. I show a preview and require confirmation before any write.';
        } else {
          replyText = 'I can help manage your provider listings. Try “Create a listing”, “Show my listings”, “Edit MP-1001 price 900”, or “Pause MP-1001”.';
        }
      } catch (error) {
        replyText = `I could not complete that action: ${error.message || 'unknown error'}. Nothing was saved. You can adjust the details and try again.`;
        if (state.draft && state.intent === 'create') preview = previewFor(state.draft, projects ?? [], user);
      }

      state.messages.push(message('assistant', replyText));
      state.messages = state.messages.slice(-MAX_MESSAGES);
      await sessionModel.save(user.id, session.id, state);
      return {
        sessionId: session.id,
        messages: state.messages,
        reply: state.messages.at(-1),
        preview,
        listings,
        ...(createdListing ? { createdListing } : {}),
      };
    },

    async get(user, sessionId) {
      providerGuard(user);
      const session = await sessionModel.load(user.id, text(sessionId, 'session ID', 100));
      requireThat(session, 'Assistant session not found.', 404);
      return { sessionId: session.id, messages: session.state?.messages ?? [], preview: null };
    },

    async reset(user, sessionId) {
      providerGuard(user);
      await sessionModel.remove(user.id, text(sessionId, 'session ID', 100));
      return { ok: true };
    },
  };
}
