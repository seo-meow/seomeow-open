import type { ExtensionManifest } from "@seomeow/sdk"
import AjvModule, { type ErrorObject } from "ajv"
import addFormatsModule from "ajv-formats"
import { parse as parseYaml, YAMLParseError } from "yaml"
import schema from "../schema/extension.schema.json" with { type: "json" }

// ajv and ajv-formats ship CommonJS; under ESM the class sits on `.default`.
const Ajv = ((AjvModule as unknown as { default?: typeof AjvModule }).default ?? AjvModule) as typeof AjvModule
const addFormats = ((addFormatsModule as unknown as { default?: typeof addFormatsModule }).default ??
  addFormatsModule) as typeof addFormatsModule

const ajv = new Ajv({ allErrors: true, strict: false })
addFormats(ajv)
const validateSchema = ajv.compile<ExtensionManifest>(schema)

export { schema as manifestSchema }

export interface ValidationResult {
  valid: boolean
  /** Human-readable problems, one per line, e.g. `/status: must be one of stable, beta, planned`. */
  errors: string[]
  manifest?: ExtensionManifest
}

function formatError(error: ErrorObject): string | null {
  const at = error.instancePath || "/"
  switch (error.keyword) {
    case "required":
      return `${at === "/" ? "" : at}/${(error.params as { missingProperty: string }).missingProperty}: required field is missing`
    case "additionalProperties":
      return `${at === "/" ? "" : at}/${(error.params as { additionalProperty: string }).additionalProperty}: unknown field`
    case "enum":
      return `${at}: must be one of ${(error.params as { allowedValues: unknown[] }).allowedValues.join(", ")}`
    case "const":
      return `${at}: must be ${JSON.stringify((error.params as { allowedValue: unknown }).allowedValue)}`
    case "contains":
      return `${at}: must contain "webhooks" when events are set`
    // `if`/`anyOf` wrappers repeat the concrete errors listed next to them.
    case "if":
    case "anyOf":
      return null
    default:
      return `${at}: ${error.message ?? error.keyword}`
  }
}

/** Validate a manifest object against the JSON Schema. */
export function validateManifest(input: unknown): ValidationResult {
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    return { valid: false, errors: ["/: manifest must be an object (YAML mapping)"] }
  }
  if (validateSchema(input)) {
    return { valid: true, errors: [], manifest: input }
  }
  const errors = [...new Set((validateSchema.errors ?? []).map(formatError).filter((e): e is string => e !== null))]
  return { valid: false, errors: errors.length > 0 ? errors : ["/: manifest does not match the schema"] }
}

/** Parse YAML (or JSON, which is valid YAML) and validate it. */
export function validateManifestText(text: string): ValidationResult {
  let data: unknown
  try {
    data = parseYaml(text, { prettyErrors: true })
  } catch (error) {
    const message = error instanceof YAMLParseError ? error.message : String(error)
    return { valid: false, errors: [`YAML: ${message.split("\n")[0]}`] }
  }
  return validateManifest(data)
}
