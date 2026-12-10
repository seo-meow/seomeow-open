/**
 * Blocks this service serves. Add a file in this folder and list it here: the preview picks it up
 * on save, and the deployed service serves it at /block/<id>.
 */
import leadForm from "./lead-form.js"
import related from "./related.js"
import subscribe from "./subscribe.js"

export const BLOCKS = [subscribe, related, leadForm]
