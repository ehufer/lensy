declare module "@microsoft/copilot-sdk/extension" {
    export interface ResponseSchema<T = unknown> {
        parse(value: unknown): T;
        toJSONSchema(): Record<string, unknown>;
    }

    export interface CopilotSession {
        sendAndWait<T>(
            options: {
                readonly prompt: string;
                readonly displayPrompt?: string;
                readonly maxToolTurns?: number;
            },
            schema: ResponseSchema<T>,
            timeout?: number,
        ): Promise<T>;
    }

    export interface CanvasActionContext {
        readonly instanceId: string;
        readonly input?: unknown;
        readonly workingDirectory?: string;
        readonly session: CopilotSession;
    }

    export interface CanvasOpenContext {
        readonly instanceId: string;
        readonly input?: unknown;
        readonly workingDirectory?: string;
        readonly session: CopilotSession;
    }

    export interface CanvasCloseContext {
        readonly instanceId: string;
        readonly workingDirectory?: string;
    }

    export interface CanvasAction {
        readonly name: string;
        readonly description?: string;
        readonly inputSchema?: Record<string, unknown>;
        readonly handler: (context: CanvasActionContext) => Promise<unknown> | unknown;
    }

    export interface CanvasDeclaration {
        readonly id: string;
        readonly displayName: string;
        readonly description: string;
        readonly inputSchema?: Record<string, unknown>;
        readonly actions?: readonly Omit<CanvasAction, "handler">[];
    }

    export interface CanvasDefinition extends CanvasDeclaration {
        readonly actions?: readonly CanvasAction[];
        readonly open: (context: CanvasOpenContext) => Promise<{ readonly title: string; readonly url: string }>;
        readonly onClose?: (context: CanvasCloseContext) => Promise<void>;
    }

    export class CanvasError extends Error {
        constructor(code: string, message: string);
    }

    export function createCanvas(options: CanvasDefinition): CanvasDefinition;
    export function joinSession(options: {
        readonly canvases: { readonly definitions: readonly CanvasDefinition[] };
    }): Promise<CopilotSession>;
}
