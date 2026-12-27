/**
 * Decides in code whether a message is a plain yes or no, in English, Hinglish or
 * Hindi. Anything with extra content, such as "yes, but make it two" or "haan par
 * do kar do", is neither and goes to the model.
 */
const clean = (text: string) =>
  text
    .normalize("NFC")
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^\p{L}\p{M}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

const any = (phrases: string) =>
  `(?:${phrases
    .trim()
    .split(/\s*\|\s*/)
    .join("|")})`;

const AGREE = any(
  "yes | yeah | yep | yup | sure | ok | okay | haan ji | ji haan | haan | han | haa | ji | theek hai | thik hai | हाँ जी | हां जी | जी हाँ | जी हां | हाँ | हां | जी | ठीक है",
);
const ACTION = any(
  `confirm the order | confirm it | confirmed | confirm karo | confirm kar do | confirm
  | place the order | place my order | place order | place it | order it | go ahead | do it
  | order kar do | order kardo | order karo | order laga do | kar do | kardo | mangwa do | manga do
  | कन्फर्म करो | कन्फर्म कर दो | कन्फर्म | ऑर्डर कर दो | ऑर्डर करो | कर दो | मंगवा दो | मँगवा दो`,
);
const POLITE = any("please | thanks | thank you | now | plz | प्लीज़ | प्लीज | धन्यवाद");
const REFUSE = any(
  `no | nope | nah | cancel it | cancel karo | cancel kar do | cancel | stop | not now
  | dont order it | dont order | do not order it | do not order | dont
  | nahi chahiye | nahin chahiye | nahi | nahin | mat karo | rehne do | abhi nahi | abhi nahin
  | नहीं चाहिए | नहीं | मत करो | रहने दो | अभी नहीं | कैंसिल करो | कैंसिल कर दो | कैंसिल`,
);

const YES = new RegExp(
  `^(?:${AGREE}(?: ${POLITE})?(?: ${ACTION})?|${ACTION})(?: ${POLITE})?$`,
  "u",
);
const NO = new RegExp(`^${REFUSE}(?: ${POLITE})?$`, "u");

export const isYes = (text: string) => YES.test(clean(text));
export const isNo = (text: string) => NO.test(clean(text));

const CANCELLING = /(?:^|\s)(?:cancel|stop|dont want|nahi chahiye|nahin chahiye|कैंसिल|नहीं चाहिए)/u;

/** cancel_order is only offered to the model when the user talks about cancelling. */
export const mentionsCancelling = (text: string) => CANCELLING.test(clean(text));
