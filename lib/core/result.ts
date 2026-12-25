/** A refusal the caller can act on. Anything else that is thrown is a bug. */
export class CoreError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly nextAction: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "CoreError";
  }
}

export const toInr = (paise: number) => paise / 100;
export const toPaise = (inr: number) => Math.round(inr * 100);
export const formatInr = (paise: number) => `₹${toInr(paise).toLocaleString("en-IN")}`;
