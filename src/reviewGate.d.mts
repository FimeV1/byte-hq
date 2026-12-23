export function isFixRound(text: string | null | undefined): boolean;
export function gateReview(text: string | null | undefined): { text: string; downgraded: number };
export function fixPrompt(label: string, review: string): string;
