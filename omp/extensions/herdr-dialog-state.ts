import type { ExtensionAPI, ExtensionContext } from "@oh-my-pi/pi-coding-agent";

const active =
  process.env.HERDR_ENV === "1" &&
  Boolean(process.env.HERDR_SOCKET_PATH) &&
  Boolean(process.env.HERDR_PANE_ID) &&
  process.env.OMPCODE !== "1";

const DIALOG_METHODS = [
  "select",
  "searchSelect",
  "confirm",
  "input",
  "editor",
  "approve",
  "formDialog",
  "declinableFormDialog",
] as const;

type DialogMethod = (typeof DIALOG_METHODS)[number];

const INSTALLED = Symbol.for("omp.herdr-dialog-state.installed");

function firstLine(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const line = value.split("\n")[0]?.trim();
  return line || fallback;
}

function dialogLabel(method: DialogMethod, args: unknown[]): string {
  const first = args[0];
  if (method === "approve" && typeof first === "object" && first !== null) {
    if ("compact" in first && typeof first.compact === "string" && first.compact.trim()) {
      return firstLine(first.compact, "approval");
    }
    return firstLine("full" in first ? first.full : undefined, "approval");
  }
  if ((method === "formDialog" || method === "declinableFormDialog") && typeof first === "object" && first !== null) {
    return firstLine("title" in first ? first.title : undefined, "form input");
  }
  return firstLine(first, "waiting for user input");
}

function sharedUiContext(ui: object): object {
  const prototype: unknown = Object.getPrototypeOf(ui);
  return typeof prototype === "object" && prototype !== null && "select" in prototype && typeof prototype.select === "function"
    ? prototype
    : ui;
}

export default function (pi: ExtensionAPI) {
  if (!active) return;

  function install(_event: unknown, ctx: ExtensionContext) {
    if (!ctx.hasUI || !ctx.ui) return;
    const shared = sharedUiContext(ctx.ui);
    if (Reflect.get(shared, INSTALLED) === true) return;
    try {
      Reflect.set(shared, INSTALLED, true);
    } catch {
      return;
    }

    for (const method of DIALOG_METHODS) {
      const original = Reflect.get(shared, method);
      if (typeof original !== "function") continue;
      Reflect.set(shared, method, (...args: unknown[]) => {
        pi.events.emit("herdr:blocked", { active: true, label: dialogLabel(method, args) });
        let result: unknown;
        try {
          result = Reflect.apply(original, shared, args);
        } catch (error) {
          pi.events.emit("herdr:blocked", { active: false });
          throw error;
        }
        if (typeof result === "object" && result !== null && "then" in result && typeof result.then === "function") {
          return Promise.resolve(result).finally(() => {
            pi.events.emit("herdr:blocked", { active: false });
          });
        }
        pi.events.emit("herdr:blocked", { active: false });
        return result;
      });
    }
  }

  pi.on("session_start", install);
  pi.on("session_switch", install);
}
