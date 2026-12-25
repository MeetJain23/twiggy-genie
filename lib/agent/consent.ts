/**
 * Decides in code whether a message is a plain yes or no. Anything with extra
 * content, such as "yes, but make it two", is neither and goes to the model.
 */
const clean = (text: string) =>
  text
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^a-z\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const AGREE = "(?:yes|yeah|yep|yup|sure|ok|okay)";
const ACTION =
  "(?:confirm|confirmed|confirm it|confirm the order|place it|place the order|place my order|place order|order it|go ahead|do it)";
const POLITE = "(?:please|thanks|thank you|now)";

const YES = new RegExp(`^(?:${AGREE}(?: ${POLITE})?(?: ${ACTION})?|${ACTION})(?: ${POLITE})?$`);
const NO =
  /^(?:no|nope|nah|cancel|cancel it|stop|not now|dont|dont order|dont order it|do not order|do not order it)(?: thanks| thank you| please)?$/;

export const isYes = (text: string) => YES.test(clean(text));
export const isNo = (text: string) => NO.test(clean(text));

/** cancel_order is only offered to the model when the user talks about cancelling. */
export const mentionsCancelling = (text: string) => /\b(cancel|stop|dont want)\b/.test(clean(text));
