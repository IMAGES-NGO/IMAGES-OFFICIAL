"use client";

import Image from "next/image";
import { useState } from "react";
import { Code2, GitBranch, Terminal } from "lucide-react";

const developers = [
  { name: "Kanavpreet Singh", role: "Main lead", photo: "placeholder_1.jpg" },
  { name: "Aryan Vasudev", role: "Developer", photo: "Aryan_Vasudev.jpeg" },
  { name: "Money Kumar", role: "Developer", photo: "placeholder_2.jpg" },
  { name: "Rahul Patra", role: "Developer", photo: "placeholder_1.jpg" },
  { name: "Mithas Janbade", role: "Developer", photo: "Mithas_Janbade.jpeg" },
];
const mentions = [
  { name: "Shadman Ali", photo: "Shadman_Ali.jpeg" },
  { name: "Manas Bhatia", photo: "Manas_Bhatia.jpeg" },
];

function Portrait({ name, photo, compact = false }: { name: string; photo: string; compact?: boolean }) {
  const [failed, setFailed] = useState(false);
  const placeholder = failed || photo.startsWith("placeholder");
  return (
    <div className={`relative overflow-hidden bg-zinc-100 ${compact ? "h-36 w-36 shrink-0 rounded-xl" : "aspect-[4/5] rounded-xl"}`}>
      <Image
        src={`/dev_photos/${failed ? "placeholder_2.jpg" : photo}`}
        alt={placeholder ? `Placeholder portrait for ${name}` : name}
        fill
        sizes={compact ? "144px" : "(max-width: 639px) 85vw, (max-width: 1023px) 42vw, 210px"}
        className="object-cover object-top transition-transform duration-500 motion-safe:group-hover:scale-105"
        onError={() => setFailed(true)}
      />
    </div>
  );
}

export default function DeveloperTeam() {
  return (
    <section id="developers" aria-labelledby="developers-heading" className="mt-20 border-t border-zinc-100 pt-20 lg:mt-24 lg:pt-24">
      <div className="text-center">
        <span className="inline-flex items-center gap-2 rounded-full border border-sky-100 bg-sky-50 px-3 py-1 font-mono text-xs text-sky-600">
          <Terminal size={14} aria-hidden="true" /> meet the developers
        </span>
        <h2 id="developers-heading" className="mt-4 font-primary-italic text-4xl text-zinc-900 sm:text-5xl lg:text-6xl">The people behind the pixels.</h2>
        <p className="mx-auto mt-4 max-w-xl text-lg text-zinc-500">Built with care, curiosity, and a shared love for IMAGES.</p>
      </div>

      <div className="mt-12 overflow-hidden rounded-3xl border border-zinc-200 bg-zinc-50 p-4 sm:p-6 lg:p-8">
        <div className="mb-6 flex items-center justify-between gap-3 border-b border-zinc-200 pb-5 font-mono text-xs text-zinc-500">
          <span className="flex items-center gap-2"><Code2 size={16} className="text-sky-500" aria-hidden="true" /> images / team</span>
          <span className="flex items-center gap-2"><GitBranch size={14} aria-hidden="true" /> main</span>
        </div>
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {developers.map((developer, index) => (
            <li key={developer.name} className="group rounded-2xl border border-zinc-200 bg-white p-3 transition-shadow duration-300 hover:shadow-[var(--shadow-card-hover)] hover:border-sky-200">
              <Portrait {...developer} />
              <div className="px-1 pb-2 pt-5">
                <span className="font-mono text-[11px] text-sky-600">{`// ${String(index + 1).padStart(2, "0")}`}</span>
                <h3 className="mt-2 text-lg font-bold leading-snug text-zinc-900">{developer.name}</h3>
                <p className="mt-2 text-sm text-zinc-500">{developer.role}</p>
              </div>
            </li>
          ))}
        </ul>
        <div className="mt-8 border-t border-zinc-200 pt-6">
          <h3 className="mb-4 font-mono text-xs uppercase tracking-widest text-zinc-500">Special mentions</h3>
          <ul className="grid gap-4 sm:grid-cols-2">
            {mentions.map((person) => (
              <li key={person.name} className="group flex min-h-44 items-center gap-4 rounded-2xl border border-zinc-200 bg-white p-4">
                <Portrait {...person} compact />
                <div><h4 className="font-bold text-zinc-900">{person.name}</h4><p className="mt-1 text-sm text-zinc-500">With special thanks</p></div>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
