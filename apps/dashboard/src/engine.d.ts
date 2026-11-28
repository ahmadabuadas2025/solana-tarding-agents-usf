// The in-browser engine is typechecked on its own (tsconfig.engine.json),
// because it compiles server code; the console only sees this surface.
declare module 'virtual:usf-engine' {
  export interface Engine {
    handle(method: string, path: string, body: unknown): Promise<{ status: number; payload: unknown }>;
    save(): Promise<void>;
  }
  export function startEngine(): Promise<Engine>;
  export function resetEngineData(): Promise<void>;
}
