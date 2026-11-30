import { describe, expect, it } from "vitest"
import { VERSION } from "@seomeow/sdk"

describe("workspace", () => {
  it("resolves workspace packages from source", () => {
    expect(VERSION).toBe("0.0.0")
  })
})
