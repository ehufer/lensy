declare module "@microsoft/copilot-sdk/extension" {
    export interface ResponseSchema<T = unknown> {
        parse(value: unknown): T;
        toJSONSchema(): Record<string, unknown>;
    }

    export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

    export interface SessionEvent {
        readonly type: string;
        readonly data?: unknown;
    }

    export interface WorkflowRunResult {
        readonly runId: string;
        readonly status: string;
        readonly result?: JsonValue;
        readonly error?: string;
        readonly failure?: { readonly type?: string; readonly kind?: string };
        readonly reason?: string;
    }

    // Opaque in the real SDK; only produced by defineWorkflow and passed back to run().
    export interface WorkflowHandle<TArgs extends JsonValue = JsonValue> {
        readonly meta: { readonly name: string };
        readonly __workflowArgs?: TArgs;
    }

    export interface WorkflowAgentReference {
        readonly __workflowAgentReference?: true;
    }

    export interface WorkflowContext<TArgs extends JsonValue = JsonValue> {
        readonly runId: string;
        readonly args: TArgs;
        readonly agents: Readonly<Record<string, WorkflowAgentReference>>;
        agent(prompt: string, options?: {
            readonly label?: string;
            readonly schema?: Record<string, unknown>;
            readonly agent?: string | WorkflowAgentReference;
            readonly timeoutSeconds?: number;
        }): Promise<unknown>;
    }

    export interface WorkflowDefinition<TArgs extends JsonValue, TResult extends JsonValue | void> {
        readonly meta: {
            readonly name: string;
            readonly description: string;
            readonly phases: readonly { readonly title: string; readonly detail?: string }[];
            readonly argsSchema?: Record<string, unknown>;
            readonly limits?: { readonly maxTotalSubagents?: number; readonly timeoutSeconds?: number };
        };
        readonly agents?: Record<string, {
            readonly name: string;
            readonly displayName?: string;
            readonly description?: string;
            readonly prompt: string;
            readonly tools: readonly [];
            readonly infer: false;
        }>;
        run(context: WorkflowContext<TArgs>): Promise<TResult>;
    }

    export interface SessionWorkflowApi {
        run<TArgs extends JsonValue>(
            workflow: WorkflowHandle<TArgs>,
            options?: {
                readonly args?: TArgs;
                readonly notifyOnComplete?: boolean;
                readonly logPhaseNames?: boolean;
            },
        ): Promise<WorkflowRunResult>;
    }

    export interface CopilotSession {
        readonly workflow?: SessionWorkflowApi;
        on(handler: (event: SessionEvent) => void): () => void;
        sendAndWait<T>(
            options: {
                readonly prompt: string;
                readonly displayPrompt?: string;
                readonly maxToolTurns?: number;
                readonly clientTurnId?: string;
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
    export function defineWorkflow<TArgs extends JsonValue, TResult extends JsonValue | void>(
        definition: WorkflowDefinition<TArgs, TResult>,
    ): WorkflowHandle<TArgs>;
    export function joinSession(options: {
        readonly canvases: { readonly definitions: readonly CanvasDefinition[] };
        readonly workflows?: readonly WorkflowHandle<JsonValue>[];
    }): Promise<CopilotSession>;
}
