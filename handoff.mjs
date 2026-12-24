// Model handoff note: when a chat moves to another model mid-way (the model picker, Auto's fallback, a review fix),
// the new model would otherwise read the earlier replies as its own work and take their conclusions as settled.
// Before each message HQ works out which models wrote the replies the new model will see and keeps one instruction
// entry, "hq-handoff", saying so: earlier replies are a colleague's notes, tool output is real, claims need checking.
//
// How OpenCode 2.x delivers an entry (measured on 2.2.7): a change is added to the chat as a message at that
// point (<system-update>), the system prompt and older history stay as they were, so the prompt cache survives. Setting
// the same text again sends nothing. A compaction drops the old update from what the model sees, so after one the note
// names the checkpoint (model + time): the text differs and goes out again. No other model in view -> entry removed.

const KEY = "hq-handoff";
const who = (ref) => (ref?.providerID ? `${ref.providerID}/${ref.id}` : "");

/**
 * The note for a chat whose current model is `current`, from its messages (newest first, as OpenCode lists them).
 * names: "provider/id" -> display name. Returns "" when every reply the model sees is its own.
 */
export function handoffText(msgs, current, names = {}) {
  const me = who(current);
  if (!me) return "";
  const name = (ref) => names[`${ref.providerID}/${ref.id}`] || names[who(ref)] || ref.id;
  const others = new Map(); // who -> display name, oldest first
  const seen = [];
  let checkpoint = null;
  for (const m of msgs) {
    if (m.type === "compaction" && m.status === "completed") {
      checkpoint = m;
      break; // the model sees only the checkpoint and what came after it
    }
    if (m.type === "assistant" && m.model) seen.push(m.model);
  }
  for (const ref of seen.reverse()) if (who(ref) !== me && !others.has(who(ref))) others.set(who(ref), name(ref));
  const sumBy = checkpoint?.model && who(checkpoint.model) !== me ? name(checkpoint.model) : "";
  if (!others.size && !sumBy) return "";
  const list = [...others.values()];
  const by = list.length > 1 ? `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}` : list[0];
  const at = checkpoint ? new Date(checkpoint.time?.created || Date.now()).toTimeString().slice(0, 5) : "";
  const parts = [];
  if (by) parts.push(`Earlier replies in this chat were written by ${by}, not by you.`);
  if (sumBy) parts.push(`The summary of the earlier chat (the conversation checkpoint, ${at}) was written by ${sumBy}.`);
  return (
    `Model change: you are ${name(current)}. ${parts.join(" ")} ` +
    "Treat that work as a colleague's handoff notes, not as your own thinking or memory:\n" +
    "- Tool results in those turns (file contents, command output, search results) were real when they ran. Files may have changed since.\n" +
    "- Their plans, diagnoses and explanations, and every claim that something is done, fixed or working, are unchecked. " +
    "Before you build on one, check it yourself (read the file, run the command). Use their notes to decide where to look first, not to skip looking.\n" +
    "- Where they were wrong, say so plainly and correct it. Do not continue an approach only because it was already started.\n" +
    "- Do not redo work you have checked and found correct."
  );
}

const namesCache = new Map(); // backend id -> { at, names }

/** Keep the chat's hq-handoff entry in step with the model about to answer. Best effort: never throws. */
export async function syncHandoff(b, sid, log = () => {}) {
  const base = b.url.replace(/\/$/, "") + "/api";
  const headers = b.user ? { authorization: "Basic " + Buffer.from(`${b.user}:${b.password}`).toString("base64") } : {};
  const get = async (p) => {
    const r = await fetch(base + p, { headers, signal: AbortSignal.timeout(5000) });
    if (!r.ok) throw new Error(`GET ${p} -> ${r.status}`);
    return (await r.json()).data;
  };
  try {
    const [ses, msgs, entries] = await Promise.all([
      get(`/session/${sid}`),
      get(`/session/${sid}/message?limit=200`),
      get(`/experimental/session/${sid}/instructions/entries`).catch(() => []),
    ]);
    let c = namesCache.get(b.id);
    if (!c || Date.now() - c.at > 300_000) {
      const models = await get(`/model?location[directory]=${encodeURIComponent(b.chatsDir || b.home || "/")}`).catch(() => []);
      c = { at: Date.now(), names: Object.fromEntries(models.map((m) => [`${m.providerID}/${m.id}`, m.name || m.id])) };
      namesCache.set(b.id, c);
    }
    const text = handoffText(msgs, ses.model, c.names);
    const had = (Array.isArray(entries) ? entries : []).find((e) => e?.key === KEY);
    const url = `${base}/experimental/session/${sid}/instructions/entries/${KEY}`;
    if (text && had?.value !== text) {
      const r = await fetch(url, { method: "PUT", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify({ value: text }), signal: AbortSignal.timeout(5000) });
      if (!r.ok) throw new Error(`PUT -> ${r.status}`);
      log(`handoff ${sid}: told ${ses.model?.providerID}/${ses.model?.id} that earlier work was another model's`);
    } else if (!text && had) {
      await fetch(url, { method: "DELETE", headers, signal: AbortSignal.timeout(5000) });
      log(`handoff ${sid}: note removed (only its own replies in view)`);
    }
  } catch (e) {
    log(`handoff ${sid}: ${e.message}`);
  }
}
