import { KitSectionsA } from "./sections-a";
import { KitSectionsB } from "./sections-b";
import { KitSectionsC } from "./sections-c";

export function KitGallery() {
  return (
    <main className="min-h-screen bg-bg0 px-5 pb-24 pt-10 text-ink sm:px-10">
      <header className="mb-8 max-w-[760px]">
        <h1 className="text-[28px] font-semibold tracking-[-0.01em]">Redesign kit</h1>
        <p className="mt-2 text-[14px] leading-6 text-ink-mute">
          The new domain-free primitives of PLAN §4.2, with their variants and states. Development only. Compare each
          against its reference frames in <code className="font-mono text-[13px]">docs/redesign/reference/screens</code>.
        </p>
      </header>


      <KitSectionsA />
      <KitSectionsB />
      <KitSectionsC />
    </main>
  );
}
