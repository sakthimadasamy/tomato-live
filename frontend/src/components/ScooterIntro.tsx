const CSS = `
.si-wipe{animation:si-wipe 2.2s ease-out both}
.si-ride{animation:si-ride 2.2s ease-out both}
.si-spin{animation:si-spin 2.2s ease-out both}
.si-toss{animation:si-toss .9s 2.3s both}
@keyframes si-wipe{from{width:0}to{width:680px}}
@keyframes si-ride{from{transform:translateX(-80px)}to{transform:translateX(590px)}}
@keyframes si-spin{to{transform:rotate(1800deg)}}
@keyframes si-toss{0%{opacity:0;transform:translate(100px,-20px)}10%{opacity:1}45%{transform:translate(50px,-70px)}80%{transform:translate(0,0)}90%{transform:translate(0,-10px)}100%{opacity:1;transform:none}}
@media (prefers-reduced-motion:reduce){.si-wipe,.si-ride,.si-spin,.si-toss{animation:none}}
`;

function Wheel({ x }: { x: number }) {
  return (
    <g transform={`translate(${x} 215)`}>
      <g className="si-spin">
        <circle r={12} fill="#0d0b0a" stroke="#d8cfc7" strokeWidth={3} />
        <path d="M-8 0H8M0-8V8" stroke="#8d847d" strokeWidth={2} />
        <circle r={3} fill="#FBF7F0" />
      </g>
    </g>
  );
}

export default function ScooterIntro() {
  return (
    <svg viewBox="0 0 680 280" width="100%" role="img" aria-label="Food that arrives on your terms. Straight from the kitchen." style={{ display: "block", background: "#1E1A17", borderRadius: 12 }}>
      <style>{CSS}</style>
      <clipPath id="si-clip">
        <rect className="si-wipe" width={680} height={280} />
      </clipPath>
      <g clipPath="url(#si-clip)" fontFamily="'Fraunces', Georgia, serif" fontSize={52}>
        <text x={40} y={95} fill="#FBF7F0">Food that arrives</text>
        <text x={40} y={180} fill="#F27762" fontStyle="italic" textLength={340} lengthAdjust="spacingAndGlyphs">on your terms</text>
      </g>
      <path d="M20 229H660" stroke="#5a524c" strokeWidth={2} />

      <g className="si-ride" style={{ transform: "translateX(590px)" }}>
        <g fill="none" strokeLinecap="round" strokeLinejoin="round">
          <rect x={-64} y={144} width={36} height={34} rx={5} fill="#D93B2B" />
          <circle cx={-46} cy={161} r={7} fill="#FBF7F0" />
          <path d="M-60 180H-30" stroke="#b9b0a8" strokeWidth={3} />
          <path d="M-54 206C-52 188-40 182-24 182H-4C0 192 2 202 8 206H20L18 214H-18C-20 194-46 192-54 206Z" fill="#F27762" />
          <rect x={-30} y={175} width={30} height={8} rx={4} fill="#0d0b0a" />
          <path d="M31 176L37 215" stroke="#b9b0a8" strokeWidth={5} />
          <path d="M16 214L27 170Q34 166 39 172L35 188Q50 191 55 208Q38 196 26 214Z" fill="#F27762" />
          <path d="M32 170L27 159H18" stroke="#b9b0a8" strokeWidth={4} />
          <circle cx={40} cy={175} r={5} fill="#ffd873" />
          <path d="M-14 171L9 178L11 204H19" stroke="#6f8fb8" strokeWidth={9} />
          <path d="M-14 170L-3 144" stroke="#FBF7F0" strokeWidth={14} />
          <path d="M-3 148L7 164L21 160" stroke="#d8cfc7" strokeWidth={6} />
          <circle cx={3} cy={128} r={11} fill="#D93B2B" />
          <path d="M6 126H14" stroke="#bfe3f2" strokeWidth={6} />
        </g>
        <Wheel x={-36} />
        <Wheel x={37} />
      </g>

      <g className="si-toss">
        <circle cx={393} cy={171} r={9} fill="#D93B2B" />
        <path d="M387 163l6 3 6-3-3-2-3-4-2 4z" fill="#6aa85f" />
      </g>
      <text x={40} y={262} fontSize={15} fill="#CFC5B9">Straight from the kitchen.</text>
    </svg>
  );
}
