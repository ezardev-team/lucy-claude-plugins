// Tiny fixture app for selftest.mjs: list API/pages, detail pages with data-qa-field values,
// a streamed Suspense-style reveal ($RC) and deliberate defects the scripts must detect.
import http from "node:http";

const COMPANIES = [
  { id: "005930", name: "Samsung", shares: 5919637922, employees: 128881, debt: 340282, debt_unit: "USD", debt_scale: "millions", insider: null, buyback: 0, note: "hidden-extra" },
  { id: "000270", name: "Kia", shares: 400000000, employees: 36600, debt: 1200, debt_unit: "KRW", debt_scale: "billions", insider: 5100, buyback: 7300000, note: "x" },
  { id: "035720", name: "Kakao", shares: 444000000, employees: 3500, debt: 10, debt_unit: "KRW", debt_scale: "mystery", insider: 0, buyback: 1000, note: "y" },
];

const fmt = (v, d = 1) => {
  for (const [b, s] of [[1e12, "T"], [1e9, "B"], [1e6, "M"], [1e3, "K"]]) if (Math.abs(v) >= b) return `${(v / b).toFixed(d).replace(/\.?0+$/, "")}${s}`;
  return String(v);
};

function detail(c) {
  // Defects: 005930 employees unabbreviated (M01), insider null shown as "0" (M06), debt without currency (M02).
  const employees = c.id === "005930" ? c.employees.toLocaleString("en-US") : fmt(c.employees);
  const insider = c.insider === null ? (c.id === "005930" ? "0" : "—") : c.insider === 0 ? "0" : fmt(c.insider);
  const debt = c.id === "005930" ? fmt(c.debt * 1e6, 2) : `${c.debt_unit} ${fmt(c.debt * 1e9, 2)}`;
  return `<main style="max-width:900px;margin:0 auto;padding:16px;font-family:sans-serif">
  <h1 class="page-title" style="font-size:48px;line-height:1.18;font-weight:600">${c.name}</h1>
  <p class="text-label" style="font-size:13px">Ownership</p>
  <div data-qa-section="ownership">
    <p>Issued shares: <span data-qa-field="ownership.issued_shares">${fmt(c.shares)} shares</span></p>
    <p>Employees: <span data-qa-field="workforce.employees">${employees} people</span></p>
    <p>Insider holding: <span data-qa-field="insider.holding">${insider}</span></p>
    <p>Debt: <span data-qa-field="debt.principal">${debt}</span></p>
    <p>Buyback: <span data-qa-field="buyback.total">${c.buyback === 0 ? "0" : fmt(c.buyback)} shares</span></p>
    <p style="color:#777;background:#888">low contrast text</p>
    <div class="bg-surface-ghost">phantom token background</div>
  </div></main>`;
}

// Accessibility defects for audit-a11y.mjs (the shared page template also lacks <html lang>).
const LATE_PAGE = `<main><h1>Late</h1><style>.hit{position:relative;display:inline-block;width:80px;height:32px;border:0;padding:0}.hit::before{content:"";position:absolute;inset:-6px 0}</style>
<button type="button" class="hit">wide hit</button> <button type="button" style="width:80px;height:32px">small hit</button><div id="late"></div>
<script>fetch("/api/slow").then(() => { document.getElementById("late").innerHTML = '<span class="text-label" style="font-size:13px;font-weight:600">late role</span>'; });</script></main>`;

const A11Y_PAGE = `<style>@keyframes spin{to{transform:rotate(360deg)}}</style>
<div style="position:fixed;top:0;left:0;right:0;height:60px;background:#fff;z-index:10;border-bottom:1px solid #ccc">sticky bar</div>
<a id="covered" href="/about" style="position:absolute;top:20px;left:300px">covered link</a>
<main style="padding:80px 16px 16px">
  <h1>Accessibility fixture</h1>
  <h3>Skipped level</h3>
  <img src="/logo.png" width="20" height="20" style="background:#ccc">
  <button type="button"><svg width="16" height="16"><path d="M0 0h16v16H0z"/></svg></button>
  <button type="button" aria-label="Close panel"><svg width="16" height="16"><path d="M0 0h16v16H0z"/></svg></button>
  <button type="button" class="nofocus" style="outline:none">No ring</button>
  <input placeholder="Search tickers">
  <table><tr><td>Revenue</td><td>1.2B</td></tr></table>
  <div aria-hidden="true"><a href="/about">hidden link</a></div>
  <span tabindex="3">jump</span>
  <p>Insider holding: <span data-qa-field="insider.holding">—</span></p>
  <div class="spin" style="width:10px;height:10px;background:#333;animation:spin 1s linear infinite"></div>
  <div style="height:20px;width:260px;overflow:hidden;font-size:16px;line-height:normal">Fits before spacing</div>
  <div style="width:600px;height:10px;background:#eee"></div>
  <div class="animate-pulse" style="width:50px;height:10px;background:#ddd"></div>
  <div role="status" aria-busy="true">Loading more</div>
  <input aria-label="Trap" onkeydown="if(event.key==='Tab'){event.preventDefault()}">
</main>`;

const page = (body, streamed) => `<!DOCTYPE html><html><head><meta charset="utf-8"><title>fixture</title></head><body style="margin:0;background:#fff;color:#111">
<header><a href="/list?page=1" style="display:inline-block;padding:4px">List</a> <a href="/about">About</a></header>
${streamed ? `<div id="B:0" role="status" aria-busy="true"><main style="max-width:900px;margin:0 auto;padding:16px"><h1 class="page-title" style="font-size:48px">&nbsp;</h1><div style="height:200px;background:#eee"></div></main></div>
<div hidden id="S:0">${body}</div>
<script>$RC=function(b,s){var t=document.getElementById(b),n=document.getElementById(s);t.replaceWith.apply(t,Array.from(n.childNodes));n.remove()};</script>
<script>$RC("B:0","S:0")</script>` : body}
</body></html>`;

export function start(port = 0) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    const send = (status, type, body) => {
      res.writeHead(status, { "content-type": type, "server-timing": 'grpc;dur=12;desc="n=1", app;dur=3' });
      res.end(body);
    };
    if (url.pathname === "/api/list") {
      const offset = Number(url.searchParams.get("offset") ?? 0);
      const limit = Number(url.searchParams.get("limit") ?? 2);
      return send(200, "application/json", JSON.stringify({ items: COMPANIES.slice(offset, offset + limit).map(c => ({ code: c.id })) }));
    }
    if (url.pathname.startsWith("/api/company/")) {
      const c = COMPANIES.find(x => x.id === url.pathname.split("/").pop());
      if (!c) return send(404, "application/json", "{}");
      return send(200, "application/json", JSON.stringify({ company: { name: c.name, shares: c.shares, employees: c.employees, insider: c.insider, buyback: c.buyback, note: c.note, debt: { value: c.debt, unit: c.debt_unit, scale: c.debt_scale } } }));
    }
    if (url.pathname === "/list") {
      const p = Number(url.searchParams.get("page") ?? 1);
      // Defect: page 2 renders an unroutable N/A link and omits nothing else.
      const items = COMPANIES.slice((p - 1) * 2, p * 2).map(c => `<li><a class="co" href="/company/${c.id}">${c.name}</a></li>`).join("");
      return send(200, "text/html", page(`<main><h1>List</h1><ul>${items}${p === 2 ? '<li><a class="co" href="/company/N/A">broken</a></li>' : ""}</ul></main>`));
    }
    if (url.pathname.startsWith("/company/")) {
      const c = COMPANIES.find(x => x.id === url.pathname.split("/").pop());
      if (!c) return send(404, "text/html", page("<main><h1>Not found</h1></main>"));
      return send(200, "text/html", page(detail(c), true));
    }
    if (url.pathname === "/api/slow") return void setTimeout(() => send(200, "application/json", "{}"), 1500);
    if (url.pathname === "/late") return send(200, "text/html", page(LATE_PAGE));
    if (url.pathname === "/a11y") return send(200, "text/html", page(A11Y_PAGE));
    if (url.pathname === "/about") return send(200, "text/html", page("<main><h1>About</h1></main>"));
    send(404, "text/plain", "not found");
  });
  return new Promise(resolve => server.listen(port, "127.0.0.1", () => resolve(server)));
}
