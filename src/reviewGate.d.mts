export function isFixRound(text: string | null | undefined): boolean;
export function gateReview(text: string | null | undefined): { text: string; downgraded: number };
export function tryItLine(review: string | null | undefined): string;
export function tryPrompt(label: string, review: string): string;
export function fixPrompt(label: string, review: string): string;
