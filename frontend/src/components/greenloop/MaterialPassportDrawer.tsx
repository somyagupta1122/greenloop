import { useEffect } from "react";
import { motion, AnimatePresence } from "motion/react";
import type { MaterialPassport, Project } from "@shared/domain/types";
import MaterialPassportView from "@/components/greenloop/MaterialPassportView";

interface MaterialPassportDrawerProps {
  material: MaterialPassport | null;
  project?: Project;
  isOpen: boolean;
  onClose: () => void;
  onAllocate?: (material: MaterialPassport) => void;
  mode?: "provider" | "receiver";
  onRequestMaterial?: (material: MaterialPassport) => void;
  onNegotiateTerms?: (material: MaterialPassport) => void;
}

export default function MaterialPassportDrawer({
  material,
  project,
  isOpen,
  onClose,
  onAllocate,
  mode = "provider",
  onRequestMaterial,
  onNegotiateTerms,
}: MaterialPassportDrawerProps) {
  // Close drawer on ESC key
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && isOpen) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  if (!material) return null;

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          {/* Backdrop on mobile / small screens */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={onClose}
            className="fixed inset-0 z-30 bg-black/40 backdrop-blur-xs lg:hidden"
            aria-hidden="true"
          />

          {/* Right-Side Drawer */}
          <motion.aside
            initial={{ x: "100%", opacity: 0.8 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: "100%", opacity: 0 }}
            transition={{ type: "spring", damping: 28, stiffness: 280 }}
            aria-label="Material Passport"
            className="fixed top-0 lg:top-16 bottom-0 right-0 z-40 flex w-full flex-col border-s border-steel-200 bg-white shadow-2xl dark:border-steel-800 dark:bg-[#17251d] sm:max-w-[480px] lg:max-w-[500px] xl:max-w-[520px]"
          >
            <MaterialPassportView
              material={material}
              project={project}
              layoutVariant="drawer"
              onClose={onClose}
              onAllocate={onAllocate}
              mode={mode}
              onRequestMaterial={onRequestMaterial}
              onNegotiateTerms={onNegotiateTerms}
            />
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}
