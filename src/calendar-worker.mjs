import { readOccurrences } from "./ical.mjs";
export { default as ICAL } from "ical.js";

export function listen() {
  self.onmessage = async ({ data }) => {
    try {
      self.postMessage(await readOccurrences(data.text, data.months, data.untitled));
    } catch {
      // Never expose feed contents in a log or error message.
      self.postMessage(null);
    }
  };
}
