import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { InputSchemaEditor } from "./ToolEditorSupport";

describe("InputSchemaEditor", () => {
  it("renders field descriptions and raw JSON editing entrypoint", () => {
    const html = renderToStaticMarkup(
      <InputSchemaEditor
        schema={{
          type: "object",
          properties: {
            expression: { type: "string", description: "Arithmetic expression to evaluate." },
          },
          required: ["expression"],
        }}
        onChange={() => undefined}
      />,
    );

    expect(html).toContain("입력 스키마");
    expect(html).toContain("설명 1/1");
    expect(html).toContain("expression");
    expect(html).toContain("Arithmetic expression to evaluate.");
    expect(html).toContain("expression 타입");
    expect(html).toContain("string");
    expect(html).toContain("number");
    expect(html).toContain("integer");
    expect(html).toContain("boolean");
    expect(html).toContain("object");
    expect(html).toContain("array");
    expect(html).not.toContain("date-time");
    expect(html).toContain("Raw JSON 직접 편집");
  });
});
