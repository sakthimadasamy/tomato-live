import { useEffect, useRef, useState } from "react";

const FOODS: Record<string, string> = {
  biryani: "Ooh, biryani! Warm spices and fluffy rice. My mouth is watering!",
  pizza: "Yay, pizza! Stretchy cheese and a crispy base. Can I have a tiny bite?",
  dosa: "Dosa time! Golden, crispy and lovely with chutney. Yum!",
  salad: "Fresh and crunchy! A salad bowl, and no tomatoes were harmed... I hope!",
};
const IDLE = [
  "What's on your mind? Something tasty?",
  "I can smell something yummy. Can you?",
  "Your tummy is calling. I heard it!",
  "Psst... biryani looks really good today.",
];

function greeting() {
  const h = new Date().getHours();
  const hello = h < 5 ? "Still awake" : h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : h < 22 ? "Good evening" : "Still awake";
  return `${hello}! Are you hungry?`;
}

const CSS = `
.tb-body{animation:tb-bob 1.8s ease-in-out infinite;transform-origin:60px 112px}
.tb-eyes{animation:tb-blink 4s infinite;transform-origin:60px 66px}
.tb-wave{animation:tb-wave 1.2s ease-in-out infinite;transform-origin:101px 74px}
@keyframes tb-bob{50%{transform:translateY(-5px) scale(.98,1.02)}}
@keyframes tb-blink{0%,92%,100%{transform:scaleY(1)}95%{transform:scaleY(.1)}}
@keyframes tb-wave{50%{transform:rotate(-25deg)}}
@media (prefers-reduced-motion:reduce){.tb-body,.tb-eyes,.tb-wave{animation:none}}
`;

export default function TomatoBuddy() {
  const box = useRef<HTMLDivElement>(null);
  const [text, setText] = useState(greeting);
  const [hushed, setHushed] = useState(false);
  const [mood, setMood] = useState<"happy" | "sad">("happy");

  // Say something new after 9 seconds of the same line
  useEffect(() => {
    if (mood === "sad") return;
    const t = setTimeout(() => setText((old) => {
      const i = IDLE.indexOf(old);
      return IDLE[(i + 1) % IDLE.length];
    }), 9000);
    return () => clearTimeout(t);
  }, [text, mood]);

  // Any element with data-food="pizza" makes the tomato talk about it
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const target = e.target as Element;
      const cancel = target.closest<HTMLElement>("[data-buddy='cancel-order']");
      if (cancel) {
        setMood("sad");
        setText("Oh no... what happened? Why did you cancel?");
        window.setTimeout(() => setMood("happy"), 10000);
        return;
      }
      const el = target.closest<HTMLElement>("[data-food]");
      const line = el && FOODS[el.dataset.food ?? ""];
      if (line) {
        setMood("happy");
        setText(line);
      }
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);

  // Follow the mouse or finger across the whole page
  useEffect(() => {
    let x = window.innerWidth - 100, y = window.innerHeight - 110;
    let tx = x, ty = y, id = 0;
    const motionQuery = typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-reduced-motion: reduce)")
      : null;
    const still = motionQuery?.matches ?? false;
    const move = (e: PointerEvent) => {
      if (still) return;
      tx = Math.max(100, Math.min(window.innerWidth - 80, e.clientX + 40));
      ty = Math.max(100, Math.min(window.innerHeight - 90, e.clientY + 30));
    };
    const loop = () => {
      x += (tx - x) * 0.05;
      y += (ty - y) * 0.05;
      if (box.current) box.current.style.transform = `translate(${x}px, ${y}px)`;
      id = requestAnimationFrame(loop);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerdown", move);
    loop();
    return () => {
      cancelAnimationFrame(id);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerdown", move);
    };
  }, []);

  return (
    <>
      <style>{CSS}</style>

      {/* pointerEvents none: the tomato never blocks your buttons */}
      <div ref={box} style={{ position: "fixed", left: 0, top: 0, width: 64, zIndex: 50, pointerEvents: "none" }}>
        {!hushed && (
          <div style={{
            position: "absolute", bottom: "100%", right: 0, width: 150, padding: "7px 10px",
            background: "#fff", color: "#2b1512", borderRadius: 14, fontSize: 12, lineHeight: 1.45,
            boxShadow: "0 4px 16px rgba(0,0,0,.15)",
          }}>
            {text}
          </div>
        )}
        <svg viewBox="0 0 120 125" width={64} aria-hidden="true">
          <g className="tb-body">
            <path d="M17 74Q4 80 8 90" fill="none" stroke="#c9382c" strokeWidth={9} strokeLinecap="round" />
            <path className="tb-wave" d="M101 74Q116 68 113 56" fill="none" stroke="#c9382c" strokeWidth={9} strokeLinecap="round" />
            <path d="M60 32C78 18 108 34 108 68C108 98 86 112 60 112C34 112 12 98 12 68C12 34 42 18 60 32Z" fill="#f4503f" />
            <ellipse cx={32} cy={48} rx={10} ry={6} fill="#ff9385" transform="rotate(-35 32 48)" />
            <path d="M60 34Q48 40 34 30Q47 28 52 24Q48 17 52 13Q58 17 60 23Q65 13 75 14Q72 21 69 25Q76 28 87 29Q74 41 60 34Z" fill="#5fae52" />
            <g className="tb-eyes">
              <ellipse cx={43} cy={66} rx={9} ry={11} fill="#2b1512" />
              <ellipse cx={77} cy={66} rx={9} ry={11} fill="#2b1512" />
              <g fill="#fff">
                <circle cx={46} cy={62} r={4} /><circle cx={80} cy={62} r={4} />
                <circle cx={40} cy={71} r={1.8} /><circle cx={74} cy={71} r={1.8} />
              </g>
            </g>
            <ellipse cx={28} cy={82} rx={8} ry={5} fill="#ff9fb0" />
            <ellipse cx={92} cy={82} rx={8} ry={5} fill="#ff9fb0" />
            {mood === "sad" ? (
              <path d="M51 88Q60 79 69 88" fill="none" stroke="#2b1512" strokeWidth={3} strokeLinecap="round" />
            ) : (
              <path d="M51 82Q60 91 69 82" fill="none" stroke="#2b1512" strokeWidth={3} strokeLinecap="round" />
            )}
          </g>
        </svg>
      </div>

      <button
        onClick={() => setHushed(!hushed)}
        style={{ position: "fixed", right: 24, bottom: 84, zIndex: 39, padding: "7px 12px", borderRadius: 999, border: "1px solid #ddd", background: "#fff", color: "#2b1512", cursor: "pointer", fontSize: 13 }}
      >
        {hushed ? "Let tomato talk" : "Hush tomato"}
      </button>
    </>
  );
}
