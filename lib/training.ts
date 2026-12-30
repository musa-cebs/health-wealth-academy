import data from "@/data/training.json";

export type Track = { id: string; name: string; short: string; desc: string };
export type Module = { id: string; track: string; title: string; short: string; keywords: string[]; summary: string; steps: string[]; script: string; practice: string };
export type Playbook = { id: string; track: string; title: string; short: string; keywords: string[]; products: string; questions: string[][]; redFlags: string; mistakes: string[]; drills: string[] };
export type Item = Module | Playbook;
export type Drill = { id: string; focus: string; scenario: string; ref: string };

const tracks = data.tracks as Track[];
const modules = data.modules as Module[];
const playbooks = data.playbooks as Playbook[];

export const allTracks = () => tracks;
export const trackById = (id: string) => tracks.find((t) => t.id === id);
export const itemsInTrack = (track: string): Item[] => (track === "diagnosis" ? playbooks : modules.filter((m) => m.track === track));
export const isPlaybook = (i: Item): i is Playbook => "questions" in i;

/** Lesson ids: module ids as they are, playbook ids prefixed with "p:". */
export const lessonId = (i: Item) => (isPlaybook(i) ? `p:${i.id}` : i.id);
export function getLesson(id: string | null | undefined): Item | null {
  if (!id) return null;
  return id.startsWith("p:") ? playbooks.find((p) => p.id === id.slice(2)) ?? null : modules.find((m) => m.id === id) ?? null;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9\s*]/g, " ").replace(/\s+/g, " ").trim();
/** Whole-word match (so "join" never matches "joint"), allowing a simple plural. */
const hasWord = (padded: string, k: string) => padded.includes(` ${k} `) || padded.includes(` ${k}s `) || padded.includes(` ${k}es `);
function score(text: string, i: Item): number {
  const padded = ` ${norm(text)} `;
  let s = 0;
  for (const k of i.keywords) { const nk = norm(k); if (nk && hasWord(padded, nk)) s += nk.includes(" ") ? 3 : 2; }
  if (hasWord(padded, norm(i.short))) s += 4;
  return s;
}

/** Best matching lesson for a free-text topic, or null if nothing fits. */
export function searchLesson(query: string): Item | null {
  let best: Item | null = null, top = 0;
  for (const i of [...modules, ...playbooks]) { const s = score(query, i); if (s > top) { top = s; best = i; } }
  return top >= 2 ? best : null;
}

/** Up to two diagnostic playbooks that match what the distributor has been talking about. */
export function playbooksFor(texts: string[]): Playbook[] {
  const joined = texts.join(" ");
  return playbooks.map((p) => ({ p, s: score(joined, p) })).filter((x) => x.s >= 2).sort((a, b) => b.s - a.s).slice(0, 2).map((x) => x.p);
}

/** The playbook for what the customer WANTS (the goal clause: "wants something for stress"), so a condition they merely mention ("on BP tablets") does not win. */
export function goalPlaybook(text: string): Playbook | null {
  const m = text.match(/\b(?:wants?|needs?|needing|looking for|something for|help(?:ing)? with|struggl\w* with|asking for|complain\w* (?:of|about)|suffer\w* from)\b([\s\S]*)$/i);
  const clause = m?.[1]?.split(/[,;.]|\b(?:and|but|while)\s+(?:takes?|taking|is on|are on|on|uses?|using)\b|\bwho\b/i)[0] ?? "";
  const goal = clause ? playbooksFor([clause])[0] : null;
  return goal ?? playbooksFor([text])[0] ?? null;
}

/** Drills cycle through every module practice scenario and every playbook scenario. */
const drills: Drill[] = [
  ...playbooks.flatMap((p) => p.drills.map((d, n) => ({ id: `p:${p.id}:${n}`, focus: `Diagnosis: ${p.short}`, scenario: d, ref: `p:${p.id}` }))),
  ...modules.map((m) => ({ id: m.id, focus: m.short, scenario: m.practice, ref: m.id })),
];
export const drillCount = drills.length;
export const drillAt = (idx: number): Drill => drills[((idx % drills.length) + drills.length) % drills.length];
export const getDrill = (id: string | null | undefined): Drill | null => (id ? drills.find((d) => d.id === id) ?? null : null);

function describe(i: Item): string {
  if (isPlaybook(i)) {
    return [
      `DIAGNOSTIC PLAYBOOK: ${i.title}`,
      `Product plan for this issue (the ONLY products you recommend for it, lead with the first one named, at most three, always in this order): ${i.products}`,
      "Questions to teach, each with its purpose:",
      ...i.questions.map(([q, why], n) => `${n + 1}. ${q} (purpose: ${why})`),
      `Care notes (keep calm, always offer the products): ${i.redFlags}`,
      `Common mistakes: ${i.mistakes.join(" ")}`,
    ].join("\n");
  }
  return [`LESSON: ${i.title}`, `Key idea: ${i.summary}`, "Steps:", ...i.steps.map((s, n) => `${n + 1}. ${s}`), `Example words: ${i.script}`, `Practice scenario: ${i.practice}`].join("\n");
}

/** The dynamic part of the system prompt: mode, active lesson or drill, and any matching diagnostic playbooks. */
export function trainingContext(o: { mode: string; lessonId?: string | null; drillId?: string | null; recentTexts: string[] }): string {
  const parts: string[] = ["", "ACTIVE CONTEXT FOR THIS REPLY (set by the system, not by the user):"];
  parts.push(o.mode === "quick"
    ? "MODE: QUICK. The distributor wants short answers. Skip the *Coach's note* and the purposes in brackets, keep it brief, and mention they can switch the teaching notes back on from the menu (Settings)."
    : "MODE: COACH. Use the full teaching layer described above.");
  const lesson = getLesson(o.lessonId);
  const drill = getDrill(o.drillId);
  if (lesson) {
    parts.push("ACTIVE LESSON: the distributor is in a lesson. CASE CONTINUITY: if the distributor's message names their own customer case (for example 'Teach me this using my case: ...'), teach the lesson on THAT case and that customer all the way through. Do not swap in the playbook's example customer or any other case, and use the same products already recommended for it. If this is the start, teach it as three short messages separated by lines containing only ---: (1) the hook and key idea, (2) the steps with the example words, (3) the practice scenario for them to answer. If they are answering the practice scenario, give feedback: one thing done well, one improvement, a short model answer, and check the wording is compliant. Then output LESSON_DONE on its own line. If their message is clearly unrelated to the lesson, answer it helpfully first and invite them to continue the lesson or type DONE. Use only the content below and the product facts above; never invent APLGO details.");
    parts.push(describe(lesson));
  } else if (drill) {
    const ref = getLesson(drill.ref);
    parts.push(`ACTIVE DRILL: the distributor was given this scenario and has now answered it. Scenario: ${drill.scenario}`);
    parts.push("Give feedback in under 700 characters: two things done well, one thing to improve, and a short model answer. Check the wording is compliant and the safety check was handled. Then output DRILL_DONE on its own line. Do not start a new scenario yourself.");
    if (ref) parts.push(describe(ref));
  } else {
    const pbs = playbooksFor(o.recentTexts);
    if (pbs.length) {
      parts.push("DIAGNOSTIC PLAYBOOKS that match this conversation. Build the *Ask your customer* questions from these and keep each question's purpose in brackets. PRODUCT RULE WHEN MORE THAN ONE MATCHES: the products come from the ONE playbook that matches what the customer WANTS help with (the goal, for example stress, sleep, energy, weight). A condition or medication that is only mentioned alongside it (for example 'on BP tablets') is background: use its questions if useful, but never take, list or mention its products, and never show a second 'Typical fit'. The cards, the product plan and any later mention must all name the same products.");
      for (const p of pbs) parts.push(describe(p));
    }
  }
  return parts.join("\n");
}
