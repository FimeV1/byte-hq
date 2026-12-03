// node dev/title_test.mjs: which chat titles count as generic, and which message says what a chat is about (auto.mjs).
import { GENERIC_TITLE, titleSource } from "../auto.mjs";
let bad = 0;
const t = (name, got, want) => { const ok = got === want; if (!ok) bad++; console.log(ok ? "ok  " : "FAIL", name, ok ? "" : `got ${JSON.stringify(got)}`); };
for (const g of ["Greeting", "Casual greeting", "Greetings and small talk", "", "New session - 2026-11-25", "hi", "Untitled"]) t(`generic: "${g}"`, GENERIC_TITLE.test(g), true);
for (const g of ["Login page redesign", "Push main branch", "Discord bot restart"]) t(`kept: "${g}"`, GENERIC_TITLE.test(g), false);
t("skips hi", titleSource(["Hi", "Add a dark mode toggle to the settings page"]), "Add a dark mode toggle to the settings page");
t("skips several openers", titleSource(["hey!", "test", "you there?", "Why is the build slow?"]), "Why is the build slow?");
t("skips HQ nudges", titleSource(["Hi", "Go on: do that now. (Your last message…)", "fix the login bug"]), "fix the login bug");
t("only hi so far -> none", titleSource(["Hi", "hello"]), "");
t("skips continue/ok", titleSource(["Continue", "ok", "Can you check the backups ran?"]), "Can you check the backups ran?");
t("hi with a real ask is kept", titleSource(["Hi, can you check why the server is down?"]), "Hi, can you check why the server is down?");
process.exit(bad ? 1 : 0);
