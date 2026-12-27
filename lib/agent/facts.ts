/**
 * Stops invented food from reaching the user. A price or a "from <restaurant>" in the
 * model's text must appear in something the server or the user said. The check reads
 * whole sentences, so each one is held back until it is complete.
 */
const PRICE =
  /(?:₹|\brs\.?|\binr)\s*(\d[\d,]*)|\b(\d[\d,]*)\s*(?:rupees?|rupaye|rupaiye|रुपये|रुपए)/giu;
const PLACE = /\b(?:from|at)\s+((?:[A-Z][\w'&-]*)(?:\s+(?:[A-Z][\w'&-]*|\d+\b))*)/gu;
/** "2 for ₹544" is fine when the dish costs ₹272. */
const MOST_UNITS = 20;

export class Facts {
  private text = "";
  private readonly numbers = new Set<number>();

  /** Remembers what a tool, the user or the current state said. */
  learn(source: unknown) {
    const text = typeof source === "string" ? source : JSON.stringify(source);
    this.text += ` ${text.toLowerCase()}`;
    for (const [n] of text.matchAll(/(?<![\w.])\d[\d,]*(?![\w])/g)) {
      this.numbers.add(Number(n.replaceAll(",", "")));
    }
  }

  private priced(value: number) {
    if (this.numbers.has(value)) return true;
    for (let units = 2; units <= MOST_UNITS; units++) {
      if (value % units === 0 && value / units >= 20 && this.numbers.has(value / units))
        return true;
    }
    return false;
  }

  supports(sentence: string) {
    for (const [, before, after] of sentence.matchAll(PRICE)) {
      if (!this.priced(Number((before ?? after ?? "").replaceAll(",", "")))) return false;
    }
    for (const [, place] of sentence.matchAll(PLACE)) {
      if (!this.text.includes((place as string).toLowerCase())) return false;
    }
    return true;
  }
}

/** Passes on complete sentences while they are true, and nothing after the first that is not. */
export function onlyFacts(facts: Facts, write: (text: string) => void) {
  let waiting = "";
  let stopped = false;
  let inNote = false;
  /** Notes such as "[Order summary shown]" are for the model, which once repeated one. */
  const withoutNotes = (text: string) => {
    let kept = "";
    for (const char of text) {
      if (char === "[") inNote = true;
      else if (char === "]" && inNote) inNote = false;
      else if (!inNote) kept += char;
    }
    return kept;
  };
  const check = (raw: string) => {
    if (stopped) return;
    const sentence = withoutNotes(raw);
    if (sentence.trim() === "") return;
    if (facts.supports(sentence)) write(sentence);
    else stopped = true;
  };
  return {
    add(delta: string) {
      waiting += delta;
      // A sentence ends at . ! ? or a new line, but not after "Rs."
      for (;;) {
        const end = /(?<!\brs)[.!?।]\s+|\n+/iu.exec(waiting);
        if (!end) return;
        const cut = end.index + end[0].length;
        check(waiting.slice(0, cut));
        waiting = waiting.slice(cut);
      }
    },
    flush() {
      check(waiting);
      waiting = "";
    },
    get stopped() {
      return stopped;
    },
  };
}
