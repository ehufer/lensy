export interface HighlightToken {
    readonly scope: string | null;
    readonly text: string;
}

export function hasLanguage(language: string): boolean;
export function highlightSource(source: string, language: string): HighlightToken[];
