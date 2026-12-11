const token = process.env.SYNTRX_TOKEN;
if (!token) {
  console.error("SYNTRX_TOKEN missing");
  process.exit(1);
}

async function get(id) {
  const r = await fetch(`https://api.syntrexbot.com/api/v1/automations/${id}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
    },
  });
  if (!r.ok) throw new Error(`${id} ${r.status}`);
  return r.json();
}

function collectLinks(value, out = new Set()) {
  if (typeof value === "string") {
    const matches = value.match(/https?:\/\/t\.me\/[\w+/ -]+/g) || [];
    for (const m of matches) out.add(m.trim());
    return out;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectLinks(item, out);
    return out;
  }
  if (value && typeof value === "object") {
    for (const v of Object.values(value)) collectLinks(v, out);
  }
  return out;
}

(async () => {
  const ids = [603, 604, 605];
  const summary = [];

  for (const id of ids) {
    const a = await get(id);
    const nodes = a.graph?.nodes || [];
    const payments = [];
    const delivers = [];

    for (const n of nodes) {
      const type = String(n.type || "");
      const d = n.data || {};
      const idStr = String(n.id || "");

      if (type.includes("payment") || idStr.startsWith("payment")) {
        payments.push({
          id: n.id,
          keys: Object.keys(d),
          data: d,
        });
      }

      if (
        type.includes("deliver") ||
        idStr.startsWith("deliver") ||
        /entreg|invite|channel/i.test(JSON.stringify(d))
      ) {
        delivers.push({
          id: n.id,
          type,
          keys: Object.keys(d),
          data: d,
        });
      }
    }

    summary.push({
      id,
      name: a.name,
      bot_id: a.bot_id,
      nodeCount: nodes.length,
      nodeTypes: [...new Set(nodes.map((n) => n.type || String(n.id).split("-")[0]))],
      links: [...collectLinks(a.graph)],
      payments,
      delivers,
    });
  }

  const fs = require("fs");
  const outPath = "scripts/syntrex-deliverables-out.json";
  fs.writeFileSync(outPath, JSON.stringify(summary, null, 2), "utf8");
  console.log(`wrote ${outPath} (${summary.length} automations)`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
