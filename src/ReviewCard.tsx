import { memo, useMemo } from "react";
import { LoaderCircle, ScanSearch, X } from "lucide-react";
import { isAuto, markReviewAsked, reviewAsked, sendPrompt, startReview, useStore } from "./store";
import { buildTurns, viewTurn } from "./turns";
import { Markdown } from "./Markdown";
import { CopyButton } from "./Chat";
import { fixPrompt, gateReview, tryItLine, tryPrompt } from "./reviewGate.mjs";

/**
 * Under a turn that changed files: ask whether to have the changes reviewed, then show the review.
 * `ask` is true only for the turn the offer belongs to: the newest finished turn, or in a copy chat the last
 * turn that changed files (the copy is applied as one commit, so a newer message must not hide the review).
 */
export const ReviewCard = memo(function ReviewCard({ turnUserId, ask }: { turnUserId: string; ask: boolean }) {
  const review = useStore((s) => (s.current?.sessionId ? s.chat[s.current.sessionId]?.reviews[turnUserId] : undefined));
  const reviewChat = useStore((s) => (review ? s.chat[review.sid] : undefined));
  const running = useStore((s) => (review ? !!s.active[review.sid] : false));
  const asked = useStore(() => reviewAsked(turnUserId));
  const auto = useStore((s) => isAuto(s)); // in Auto chats the fix is sent automatically

  const result = useMemo(() => {
    const turns = buildTurns(reviewChat?.messages || []);
    const t = turns[turns.length - 1];
    return t ? viewTurn(t, running) : null;
  }, [reviewChat?.messages, running]);

  // A [BLOCKER] without a `Breaks when:` line counts as [MINOR] (src/reviewGate.mjs); Auto gates the same way. Only once
  // the review has finished, so a half-written finding isn't relabelled.
  const gated = useMemo(() => (running ? { text: result?.answer || "", downgraded: 0 } : gateReview(result?.answer || "")), [result?.answer, running]);

  if (review) {
    const text = gated.text;
    const thinking = running && !text;
    return (
      <div className="rv">
        <div className="rv-head">
          {running ? <LoaderCircle size={15} className="spin" /> : <ScanSearch size={15} />}
          <span>{running ? `${review.label} is reviewing the changes…` : `Review by ${review.label}`}</span>
          {!running && /VERDICT:\s*OK/i.test(text) && <span className="rv-ok">Looks good</span>}
          {!running && /VERDICT:\s*FIX/i.test(text) && <span className="rv-fix">Needs fixes</span>}
          {!running && text && <span className="spacer" />}
          {!running && text && <CopyButton text={text.replace(/^.*VERDICT:.*$/im, "").trim()} label="Copy the review" />}
        </div>
        {thinking && (
          <div className="rv-note">
            "Reading the diff (a model that has to load first can take a minute or two)…"
          </div>
        )}
        {text && <Markdown className={"rv-body" + (running ? " caret" : "")} text={text.replace(/^.*VERDICT:.*$/im, "").trim()} />}
        {!running && gated.downgraded > 0 && (
          <div className="rv-note">
            {gated.downgraded === 1 ? "1 point was" : `${gated.downgraded} points were`} marked as a blocker without saying how it breaks, so HQ counts {gated.downgraded === 1 ? "it" : "them"} as minor.
          </div>
        )}
        {result?.error && <div className="notice err">{result.error}</div>}
        {!running && text && !/VERDICT:\s*OK/i.test(text) && !(auto && /VERDICT:\s*FIX/i.test(text)) && (
          <div className="rv-btns">
            <button
              type="button"
              className="btn primary"
              onClick={() =>
                sendPrompt(fixPrompt(review.label, text)).catch(() => {})
              }
            >
              Ask it to fix these
            </button>
          </div>
        )}
        {/* Nothing to fix, but the change was never run for real on its normal path (Auto sends this round itself). */}
        {!running && /VERDICT:\s*OK/i.test(text) && tryItLine(text) && !auto && (
          <>
            <div className="rv-note">Not tried for real yet: {tryItLine(text)}</div>
            <div className="rv-btns">
              <button type="button" className="btn primary" onClick={() => sendPrompt(tryPrompt(review.label, text)).catch(() => {})}>
                Ask it to try it for real
              </button>
            </div>
          </>
        )}
        {/* A review that passed can still list optional points (tidying, rare cases): a button for when the user wants them done. */}
        {!running && /VERDICT:\s*OK/i.test(text) && (/\[MINOR\]/i.test(text) || /^\s*(\d+[.)]|[-*])\s+\S/m.test(text.replace(/^.*VERDICT:.*$/im, ""))) && (
          <div className="rv-btns">
            <button
              type="button"
              className="btn"
              onClick={() =>
                sendPrompt(
                  `${review.label} independently reviewed your last changes. It found nothing that must change, but listed these points:\n\n${text}\n\nThe user wants them fixed too. Fix each one with the smallest change that does it. If one isn't worth changing or you disagree, say why instead of changing the code.`,
                ).catch(() => {})
              }
            >
              Fix these anyway
            </button>
          </div>
        )}
      </div>
    );
  }

  if (!ask || asked) return null;
  return (
    <div className="rv ask">
      <div className="rv-head">
        <ScanSearch size={15} />
        <span>Review these changes?</span>
        <span className="spacer" />
        <button type="button" className="act" onClick={() => markReviewAsked(turnUserId)} aria-label="No review" title="No"><X size={15} /></button>
      </div>
      <div className="rv-note">
        Auto's model reviews it (your main model if it's free, otherwise the fallback), but never the model that did the work when the other one is set up. It reads only your request, the diff and the commands the work ran, and can't change anything.
      </div>
      <div className="rv-btns">
        <button type="button" className="btn" onClick={() => markReviewAsked(turnUserId)}>No</button>
        <button type="button" className="btn primary" onClick={() => startReview(turnUserId)}>Yes</button>
      </div>
    </div>
  );
});
