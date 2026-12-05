// Generates 6 crisp JPEG fixtures for Part 5 Photo + Search automated testing
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { createRequire } from "module";

const require = createRequire(new URL("../rockgpt-frontend/package.json", import.meta.url));
const { chromium } = require("@playwright/test");

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.join(__dirname, "fixtures");
fs.mkdirSync(OUT_DIR, { recursive: true });

const FIXTURES = [
  {
    filename: "photo1_product.jpg",
    html: `
      <div style="width:900px;height:640px;background:#f5f5f7;font-family:Inter,Arial,sans-serif;display:flex;align-items:center;justify-content:center;gap:40px;padding:40px;box-sizing:border-box;">
        <div style="width:260px;height:360px;background:linear-gradient(145deg,#222,#111);border-radius:26px;color:#fff;padding:28px;display:flex;flex-direction:column;justify-content:space-between;box-shadow:0 20px 50px rgba(0,0,0,0.22);">
          <div style="font-size:28px;font-weight:800;letter-spacing:4px;">SONY</div>
          <svg viewBox="0 0 200 180" style="width:180px;height:160px;margin:auto;">
            <path d="M40 110 C40 45, 160 45, 160 110" stroke="#e5e5e7" stroke-width="14" fill="none" stroke-linecap="round"/>
            <rect x="22" y="95" width="32" height="58" rx="16" fill="#d1d1d6"/>
            <rect x="146" y="95" width="32" height="58" rx="16" fill="#d1d1d6"/>
          </svg>
          <div>
            <div style="font-size:22px;font-weight:700;">WH-1000XM5</div>
            <div style="font-size:13px;color:#a1a1aa;margin-top:4px;">Wireless Noise Canceling Headphones • Model YY2954</div>
          </div>
        </div>
        <div style="max-width:440px;color:#111;">
          <div style="font-size:14px;font-weight:700;color:#2563eb;text-transform:uppercase;">Retail Specification Tag</div>
          <h1 style="font-size:32px;margin:8px 0 12px;">Sony WH-1000XM5</h1>
          <ul style="font-size:18px;line-height:1.7;color:#333;padding-left:20px;">
            <li>Integrated Processor V1 + QN1 HD Noise Canceling</li>
            <li>30-Hour Battery Life &amp; USB-C PD Fast Charge</li>
            <li>Multipoint Bluetooth 5.2 Connection</li>
          </ul>
        </div>
      </div>`,
  },
  {
    filename: "photo2_plant.jpg",
    html: `
      <div style="width:900px;height:640px;background:#eef6ee;font-family:Georgia,serif;display:flex;align-items:center;justify-content:center;gap:42px;padding:40px;box-sizing:border-box;">
        <svg viewBox="0 0 280 340" style="width:280px;height:340px;">
          <rect x="90" y="255" width="100" height="72" rx="10" fill="#b45309"/>
          <path d="M140 255 Q140 180 120 120" stroke="#166534" stroke-width="8" fill="none"/>
          <path d="M120 160 C40 120, 45 25, 130 35 C205 25, 225 125, 145 165 Z" fill="#15803d"/>
          <ellipse cx="92" cy="85" rx="18" ry="8" fill="#eef6ee" transform="rotate(-18 92 85)"/>
          <ellipse cx="170" cy="88" rx="18" ry="8" fill="#eef6ee" transform="rotate(18 170 88)"/>
          <ellipse cx="98" cy="118" rx="16" ry="7" fill="#eef6ee" transform="rotate(-14 98 118)"/>
          <ellipse cx="164" cy="122" rx="16" ry="7" fill="#eef6ee" transform="rotate(14 164 122)"/>
        </svg>
        <div style="background:#fff;border:2px solid #bbf7d0;border-radius:18px;padding:28px;max-width:410px;box-shadow:0 12px 30px rgba(0,0,0,0.08);">
          <div style="font-size:13px;font-family:Arial,sans-serif;color:#15803d;font-weight:700;">BOTANICAL SPECIMEN #204</div>
          <h2 style="font-size:30px;margin:8px 0;color:#14532d;font-style:italic;">Monstera deliciosa</h2>
          <p style="font-family:Arial,sans-serif;font-size:17px;color:#374151;line-height:1.6;">Swiss Cheese Plant — Tropical Aroid with fenestrated heart-shaped leaves.</p>
          <p style="font-family:Arial,sans-serif;font-size:15px;color:#b91c1c;margin-top:12px;">⚠ Mildly toxic to cats and dogs if ingested (calcium oxalates).</p>
        </div>
      </div>`,
  },
  {
    filename: "photo3_food.jpg",
    html: `
      <div style="width:900px;height:640px;background:#fff7ed;font-family:Arial,sans-serif;display:flex;align-items:center;justify-content:center;gap:42px;padding:40px;box-sizing:border-box;">
        <svg viewBox="0 0 320 320" style="width:320px;height:320px;">
          <circle cx="160" cy="160" r="145" fill="#d97706"/>
          <circle cx="160" cy="160" r="126" fill="#dc2626"/>
          <circle cx="120" cy="120" r="24" fill="#fef3c7"/>
          <circle cx="195" cy="115" r="26" fill="#fef3c7"/>
          <circle cx="150" cy="190" r="28" fill="#fef3c7"/>
          <circle cx="205" cy="195" r="22" fill="#fef3c7"/>
          <circle cx="105" cy="185" r="21" fill="#fef3c7"/>
          <ellipse cx="155" cy="145" rx="18" ry="10" fill="#15803d" transform="rotate(30 155 145)"/>
          <ellipse cx="125" cy="165" rx="16" ry="9" fill="#166534" transform="rotate(-25 125 165)"/>
          <ellipse cx="188" cy="165" rx="17" ry="9" fill="#15803d" transform="rotate(15 188 165)"/>
        </svg>
        <div style="max-width:420px;color:#431407;">
          <div style="font-size:13px;font-weight:700;color:#c2410c;">MENU ITEM • NAPLES</div>
          <h1 style="font-size:34px;margin:8px 0 12px;">Neapolitan Margherita Pizza</h1>
          <p style="font-size:18px;line-height:1.6;">Wood-fired blistered crust topped with San Marzano tomato sauce, fresh buffalo mozzarella, and sweet basil leaves.</p>
        </div>
      </div>`,
  },
  {
    filename: "photo4_landmark.jpg",
    html: `
      <div style="width:900px;height:640px;background:linear-gradient(180deg,#bae6fd,#e0f2fe 65%,#0284c7 65%,#0369a1);font-family:Georgia,serif;display:flex;align-items:center;justify-content:center;gap:40px;padding:40px;box-sizing:border-box;">
        <svg viewBox="0 0 360 280" style="width:360px;height:280px;">
          <rect x="40" y="210" width="280" height="24" fill="#f8fafc"/>
          <rect x="52" y="95" width="14" height="115" fill="#f1f5f9"/>
          <rect x="294" y="95" width="14" height="115" fill="#f1f5f9"/>
          <rect x="105" y="135" width="150" height="75" fill="#ffffff"/>
          <path d="M140 135 C140 70, 220 70, 220 135 Z" fill="#ffffff"/>
          <rect x="178" y="50" width="4" height="24" fill="#cbd5e1"/>
          <path d="M160 210 L160 158 C160 140, 200 140, 200 158 L200 210 Z" fill="#64748b"/>
        </svg>
        <div style="background:rgba(255,255,255,0.94);padding:26px;border-radius:16px;max-width:400px;box-shadow:0 10px 30px rgba(0,0,0,0.12);">
          <div style="font-size:12px;font-family:Arial,sans-serif;font-weight:700;color:#0369a1;">UNESCO WORLD HERITAGE SITE</div>
          <h1 style="font-size:32px;margin:8px 0;color:#0f172a;">Taj Mahal</h1>
          <p style="font-family:Arial,sans-serif;font-size:16px;color:#334155;line-height:1.55;">Ivory-white marble mausoleum on the southern bank of the Yamuna river in Agra, Uttar Pradesh, India.</p>
        </div>
      </div>`,
  },
  {
    filename: "photo5_error_screenshot.jpg",
    html: `
      <div style="width:900px;height:640px;background:#0f172a;color:#e2e8f0;font-family:Consolas,'Courier New',monospace;padding:34px;box-sizing:border-box;">
        <div style="display:flex;gap:8px;margin-bottom:20px;">
          <span style="width:12px;height:12px;border-radius:50%;background:#ef4444;display:inline-block;"></span>
          <span style="width:12px;height:12px;border-radius:50%;background:#eab308;display:inline-block;"></span>
          <span style="width:12px;height:12px;border-radius:50%;background:#22c55e;display:inline-block;"></span>
          <span style="margin-left:10px;color:#94a3b8;font-size:14px;">Next.js 16 Runtime Error — Terminal &amp; Browser</span>
        </div>
        <div style="background:#450a0a;border:1px solid #ef4444;border-radius:12px;padding:24px;margin-bottom:22px;">
          <div style="color:#fca5a5;font-size:20px;font-weight:700;margin-bottom:10px;">Unhandled Runtime Error</div>
          <div style="color:#fecaca;font-size:22px;">TypeError: Cannot read properties of undefined (reading 'map')</div>
        </div>
        <pre style="background:#1e293b;padding:20px;border-radius:12px;font-size:16px;line-height:1.6;color:#cbd5e1;">Source: components/ChatSidebar.tsx (42:18)

  40 | export function ChatSidebar({ chats }: { chats?: Chat[] }) {
  41 |   return (
&gt; 42 |     &lt;ul&gt;{chats.map((c) =&gt; &lt;li key={c.id}&gt;{c.title}&lt;/li&gt;)}&lt;/ul&gt;
     |                ^
  43 |   );
  44 | }

Call Stack: ChatSidebar -> Page (app/page.tsx:14:9)</pre>
      </div>`,
  },
  {
    filename: "photo6_handwritten_note.jpg",
    html: `
      <div style="width:900px;height:640px;background:#fefce8;padding:46px 64px;box-sizing:border-box;font-family:'Brush Script MT','Segoe Script','Comic Sans MS',cursive;color:#1e3a8a;border-left:4px solid #fca5a5;background-image:repeating-linear-gradient(#fefce8 0px,#fefce8 44px,#bfdbfe 45px);">
        <div style="font-size:36px;line-height:45px;font-weight:600;margin-top:6px;">
          Daily Note - 4 Dec 2026<br/><br/>
          1. Buy: 2L Amul Milk, 500g Almonds, Olive Oil<br/>
          2. Math Homework: Solve 2x + 7 = 19  (Find x)<br/>
          3. Study: Revise React useEffect cleanup function<br/>
          4. Call Dentist at 5:30 PM
        </div>
      </div>`,
  },
];

async function run() {
  let browser;
  for (const opts of [{ channel: "chrome", headless: true }, { channel: "msedge", headless: true }, { headless: true }]) {
    try {
      browser = await chromium.launch(opts);
      break;
    } catch {}
  }
  if (!browser) throw new Error("No Chromium/Chrome/Edge browser executable found");
  const page = await browser.newPage({ viewport: { width: 900, height: 640 } });
  for (const item of FIXTURES) {
    await page.setContent(`<!doctype html><html><body style="margin:0;">${item.html}</body></html>`);
    const outPath = path.join(OUT_DIR, item.filename);
    await page.screenshot({ path: outPath, type: "jpeg", quality: 88 });
    console.log("Generated:", item.filename, fs.statSync(outPath).size, "bytes");
  }
  await browser.close();
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
