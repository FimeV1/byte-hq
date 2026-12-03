// node plugins/hq-guard/test.mjs: the spacing-tolerant edit matcher and the question check.
import { tryMatch, badQuestion } from "./server.js";
let bad = 0;
const t = (name, text, o, n, want) => {
  const m = tryMatch(text, o, n);
  const out = m.exact ? text.replace(o, n) : m.fixed ? text.replace(m.fixed.oldString, m.fixed.newString) : null;
  const ok = JSON.stringify(out) === JSON.stringify(want);
  if (!ok) bad++;
  console.log(ok ? "ok  " : "FAIL", name, ok ? "" : "\n   got:  " + JSON.stringify(out) + "\n   want: " + JSON.stringify(want));
};
// a) a line written with 12 spaces + a 3-space gap; the model guesses 13 + 4 and wants a 4-space indent
const cfg = 'X = {\n    "fast-model":   "small",                # quick\n            "long-model": "large",   # long chats\n   }\n';
t("mis-indented line", cfg,
  '             "long-model": "large",    # long chats',
  '    "long-model": "large",    # long chats',
  'X = {\n    "fast-model":   "small",                # quick\n    "long-model": "large",    # long chats\n   }\n');
// b) mid-line fragment must not swallow the spaces before it
t("fragment", 'd = {"b":   2, "c": 3}\n', '"b": 2,', '"b": 20,', 'd = {"b": 20, "c": 3}\n');
// c) two places match once spacing is ignored -> refuse (null), let the tool fail normally
t("ambiguous", 'a =  1\na = 1\n', 'a   = 1', 'a = 2', null);
// d) context lines keep the file's spacing; the inserted line takes the real indent
t("context kept", 'M = {\n    "a":       1,   # one\n}\n',
  '     "a": 1, # one\n }', '     "a": 1, # one\n     "b": 2, # two\n }',
  'M = {\n    "a":       1,   # one\n    "b": 2, # two\n}\n');
// e) different code, not just spacing -> no match
t("real difference", 'x = foo(1)\n', 'x = foo(2)', 'x = 3', null);
// f) exact match untouched
t("exact", 'y = 1\n', 'y = 1', 'y = 2', 'y = 2\n');
// g) tabs vs spaces
t("tabs", 'def f():\n\treturn 1\n', 'def f():\n    return 1', 'def f():\n    return 2', 'def f():\n\treturn 2\n');
// h) model used 2-space indent for a 4-space file and adds a nested block
t("nested", 'def f(x):\n    if x:\n        return 1\n    return 0\n',
  '  if x:\n    return 1', '  if x:\n    if x > 5:\n      return 5\n    return 1',
  'def f(x):\n    if x:\n        if x > 5:\n          return 5\n        return 1\n    return 0\n');
// questions: a choice that also asks the user to type a value must be refused; normal ones must pass
const q = (name, input, wantBad) => { const got = !!badQuestion(input); const ok = got === wantBad; if (!ok) bad++; console.log(ok ? "ok  " : "FAIL", "question:", name); };
q("choice + typed value", { questions: [{ header: "New model", question: "How should the new model behave in the app, and what's its exact tag (I can't find it on any server yet, and context size matters)? Reply with the tag too, e.g. 'model:31b, 128k'.", options: [{ label: "Private mode (Recommended)", description: "No memory... (Tell me the exact tag in your reply — I couldn't find it.)" }, { label: "Normal mode", description: "Keeps memory. (Tell me the exact tag + context size in your reply.)" }] }] }, true);
q("plain choice", { questions: [{ header: "Mode", question: "Should the new model run in private mode like the others?", options: [{ label: "Yes (Recommended)", description: "No memory" }, { label: "No", description: "Keeps memory" }] }] }, false);
q("value with options", { questions: [{ header: "Context", question: "Which context size should it load with?", options: [{ label: "32K (Recommended)", description: "Small and fast to load" }, { label: "128K", description: "Long chats, more memory" }] }] }, false);
q("free text only", { questions: [{ header: "Name", question: "What should it be called? Tell me the name you want.", options: [] }] }, false);
q("two at once", { questions: [{ header: "Setup", question: "Which mode? And which context size?", options: [{ label: "Private", description: "x" }, { label: "Normal", description: "y" }] }] }, true);
process.exit(bad ? 1 : 0);
