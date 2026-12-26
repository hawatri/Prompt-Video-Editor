// The page works without this file; it adds the three ticks, the copy button, the agent's cursor and the entrances.
const all = (s) => [...document.querySelectorAll(s)], one = (s) => document.querySelector(s), calm = matchMedia("(prefers-reduced-motion: reduce)");

/* See it first: eight real frames, one for each choice */
const shot = one("#shot"), boxes = all(".ticks input"), LIGHT = ["cool", "warm"], names = { 0: "You take over nothing. The video stays as it was.", 1: "You take over one of three.", 2: "You take over two of three.", 3: "You take over all three." };
addEventListener("load", () => { for (let i = 0; i < 7; i++) new Image().src = `img/choice-${i}.jpg`; });
one(".ticks").addEventListener("change", () => {
  const n = boxes.reduce((a, b) => a + (b.checked ? +b.value : 0), 0);
  shot.src = `img/choice-${n}.jpg`;
  shot.alt = `A red mailbox on a hill in ${LIGHT[n & 1]} light, ${n & 2 ? "close up" : "from further away"}, with a ${n & 4 ? "large" : "small"} title`;
  one("#said").textContent = names[boxes.filter((b) => b.checked).length];
});
one(".ticks").reset();

/* Copy */
one("#copy").addEventListener("click", async (e) => {
  const t = one("#prompt"), b = e.currentTarget;
  try { await navigator.clipboard.writeText(t.value); } catch { t.select(); document.execCommand("copy"); }
  b.textContent = "Copied. Paste it into your agent"; setTimeout(() => (b.textContent = "Copy the message"), 3000);
});

/* Each chapter belongs to an agent: the bar takes its colour, and its cursor goes to the work */
const WHO = [[".ticks", ".try", "Chill Guy", "Three changes to look at", "#ffb37a", .7, .2], [".crew figure", ".crew", "Nyan Cat", "Building a graphic", "#7be0b0", .3, .12], [".point figure", ".point", "Doge", "Warming the sky", "#c4a1ff", .62, .26], [".wall figure", ".wall", "Nyan Cat", "Looking for a chart", "#fff", .5, .4], [".plan figure", ".plan", "Chill Guy", "Sorting your ideas", "#ffb37a", .3, .9], [".desk figure", ".desk", "Doge", "Matching two clips", "#c4a1ff", .3, .3], ["#copy", ".start", "Gigachad", "Ready when you are", "#ffe27a", .66, .55]];
const bar = one(".bar"), cur = one(".cursor"), fields = all("main > section, .band, .ask .head, .foot").filter((x) => !x.classList.contains("ask"));
let on = "", waiting = false;
function place() {
  waiting = false;
  const under = fields.find((f) => { const r = f.getBoundingClientRect(); return r.top <= 32 && r.bottom > 32; });
  if (under) { const s = getComputedStyle(under), light = s.color === "rgb(255, 255, 255)"; bar.style.setProperty("--under", s.backgroundColor); bar.style.setProperty("--bar", s.color); bar.classList.toggle("light", light); }
  if (calm.matches || innerWidth <= 1000) return;
  const mid = innerHeight * .55, w = WHO.find(([, s]) => { const r = one(s).getBoundingClientRect(); return r.top < mid && r.bottom > mid; });
  if (!w) { cur.style.opacity = 0; return; }
  const [sel, , name, job, c, x, y] = w, r = one(sel).getBoundingClientRect(), px = Math.min(innerWidth - 260, r.left + r.width * x), py = r.top + r.height * y;
  if (on !== sel + name) { on = sel + name; cur.style.setProperty("--c", c); one(".cursor b").textContent = name; one(".cursor i").textContent = job; }
  cur.style.opacity = py > 70 && py < innerHeight - 60 ? 1 : 0; cur.style.transform = `translate(${px}px, ${py}px)`;
}
const soon = () => { if (!waiting) { waiting = true; requestAnimationFrame(place); } };
addEventListener("scroll", soon, { passive: true }); addEventListener("resize", soon); addEventListener("load", soon); place();

/* Entrances, part by part */
const parts = all(".try .side > *, .plate, .crew h2, .people li, .crew figure, .point h2, .point figure, .point .side > *, .wall h2, .wall figure, .wall > p, .plan h2, .plan figure, .plan > p, .desk h2, .desk figure, .desk dl > div, .ask h2, .band > *, .close > *, .paste, .places li, .fine > *");
if (!calm.matches && "IntersectionObserver" in window) {
  const see = new IntersectionObserver((l) => { let i = 0; for (const e of l) if (e.isIntersecting) { e.target.style.setProperty("--d", `${i++ * .07}s`); e.target.classList.add("seen"); see.unobserve(e.target); } }, { rootMargin: "0px 0px -6% 0px" });
  for (const p of parts) { p.classList.add("in"); see.observe(p); }
}
/* A still picture for people who want no motion */
const v = one(".film video"); const still = () => { if (calm.matches) { v.pause(); v.controls = true; } else v.play().catch(() => {}); }; still(); calm.addEventListener?.("change", still);
