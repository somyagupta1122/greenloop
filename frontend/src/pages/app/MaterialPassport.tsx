import { Link, useNavigate, useParams } from "react-router";
import PageMeta from "@/components/common/PageMeta";
import { useGreenLoopStore } from "@/store/GreenLoopStore.helpers";
import { useAuth } from "@/context/AuthContext.helpers";
import MaterialPassportView from "@/components/greenloop/MaterialPassportView";

export default function MaterialPassport() {
  const { id } = useParams<{ id: string }>();
  const { dataset } = useGreenLoopStore();
  const { user } = useAuth();
  const navigate = useNavigate();

  const material = dataset.materials.find((m) => m.id === id);
  const project = dataset.projects.find((p) => p.id === material?.projectId);

  if (!material) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-24 text-center">
        <PageMeta title="Passport not found | GreenLoop" description="The requested material passport could not be found." />
        <div className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-steel-100 text-steel-500 dark:bg-steel-800 dark:text-steel-400">
          <svg className="size-7" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
            <path d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
          </svg>
        </div>
        <h3 className="mt-4 font-archivo text-2xl font-bold uppercase text-ink-900 dark:text-white">Passport not found</h3>
        <p className="mt-2 text-sm text-steel-500 dark:text-steel-400">The requested material passport could not be found or may have been deleted.</p>
        <Link
          to="/app/materials"
          className="mt-6 inline-flex min-h-11 items-center rounded-xl bg-[#164b2d] px-6 font-archivo text-sm font-semibold tracking-wide text-white hover:bg-[#22633e] transition"
        >
          Back to Material Inventory
        </Link>
      </div>
    );
  }

  const mode = user?.activeWorkspace === "receiver" ? "receiver" : "provider";

  return (
    <div className="mx-auto max-w-3xl sm:max-w-4xl px-4 sm:px-6 py-6 pb-24">
      <PageMeta
        title={`Passport ${material.id} | GreenLoop`}
        description={`Material passport for ${material.name || material.type} — ${material.quantityT.toFixed(1)} t.`}
      />

      {/* Breadcrumb Back Navigation */}
      <div className="mb-4">
        <Link
          to="/app/materials"
          className="inline-flex items-center gap-2 text-xs font-semibold text-steel-600 hover:text-ink-900 dark:text-steel-400 dark:hover:text-white transition"
        >
          <svg className="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="m15 18-6-6 6-6" />
          </svg>
          <span>Back to Material Inventory</span>
        </Link>
      </div>

      {/* Unified Material Passport View Card */}
      <div className="overflow-hidden rounded-3xl border border-steel-200 bg-white shadow-sm dark:border-steel-800 dark:bg-[#17251d]">
        <MaterialPassportView
          material={material}
          project={project}
          layoutVariant="page"
          onClose={() => navigate("/app/materials")}
          mode={mode}
        />
      </div>
    </div>
  );
}
