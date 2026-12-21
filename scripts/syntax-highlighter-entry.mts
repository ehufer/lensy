import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import c from "highlight.js/lib/languages/c";
import cpp from "highlight.js/lib/languages/cpp";
import csharp from "highlight.js/lib/languages/csharp";
import css from "highlight.js/lib/languages/css";
import diff from "highlight.js/lib/languages/diff";
import dockerfile from "highlight.js/lib/languages/dockerfile";
import go from "highlight.js/lib/languages/go";
import graphql from "highlight.js/lib/languages/graphql";
import ini from "highlight.js/lib/languages/ini";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import kotlin from "highlight.js/lib/languages/kotlin";
import makefile from "highlight.js/lib/languages/makefile";
import markdown from "highlight.js/lib/languages/markdown";
import php from "highlight.js/lib/languages/php";
import powershell from "highlight.js/lib/languages/powershell";
import protobuf from "highlight.js/lib/languages/protobuf";
import python from "highlight.js/lib/languages/python";
import ruby from "highlight.js/lib/languages/ruby";
import rust from "highlight.js/lib/languages/rust";
import scala from "highlight.js/lib/languages/scala";
import scss from "highlight.js/lib/languages/scss";
import shell from "highlight.js/lib/languages/shell";
import sql from "highlight.js/lib/languages/sql";
import swift from "highlight.js/lib/languages/swift";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";

export interface HighlightToken {
    readonly scope: string | null;
    readonly text: string;
}

const languages = {
    bash,
    c,
    cpp,
    csharp,
    css,
    diff,
    dockerfile,
    go,
    graphql,
    ini,
    java,
    javascript,
    json,
    kotlin,
    makefile,
    markdown,
    php,
    powershell,
    protobuf,
    python,
    ruby,
    rust,
    scala,
    scss,
    shell,
    sql,
    swift,
    typescript,
    xml,
    yaml,
};

for (const [name, definition] of Object.entries(languages)) {
    hljs.registerLanguage(name, definition);
}

const htmlEntityPattern = /&(?:amp|lt|gt|quot|#x27|#39);/g;
const spanTagPattern = /<span class="([^"]+)">|<\/span>/g;

function decodeHtmlEntities(value: string): string {
    return value.replace(htmlEntityPattern, (entity) => {
        switch (entity) {
            case "&amp;":
                return "&";
            case "&lt;":
                return "<";
            case "&gt;":
                return ">";
            case "&quot;":
                return '"';
            case "&#x27;":
            case "&#39;":
                return "'";
            default:
                return entity;
        }
    });
}

function parseHighlightedHtml(html: string): HighlightToken[] {
    const tokens: HighlightToken[] = [];
    const scopeStack: string[] = [];
    let cursor = 0;

    for (const match of html.matchAll(spanTagPattern)) {
        const index = match.index;
        if (index > cursor) {
            const text = decodeHtmlEntities(html.slice(cursor, index));
            if (text.length > 0) {
                tokens.push({
                    scope: scopeStack.at(-1) ?? null,
                    text,
                });
            }
        }
        const className = match[1];
        if (className !== undefined) {
            scopeStack.push(className);
        } else {
            scopeStack.pop();
        }
        cursor = index + match[0].length;
    }

    if (cursor < html.length) {
        const text = decodeHtmlEntities(html.slice(cursor));
        if (text.length > 0) {
            tokens.push({
                scope: scopeStack.at(-1) ?? null,
                text,
            });
        }
    }

    return tokens;
}

export function hasLanguage(language: string): boolean {
    return hljs.getLanguage(language) !== undefined;
}

export function highlightSource(source: string, language: string): HighlightToken[] {
    if (source.length === 0) return [];
    if (!hasLanguage(language)) return [{ scope: null, text: source }];
    try {
        const result = hljs.highlight(source, { language, ignoreIllegals: true });
        return parseHighlightedHtml(result.value);
    } catch {
        return [{ scope: null, text: source }];
    }
}
