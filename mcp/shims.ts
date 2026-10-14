/**
 * Stands in for the MCP SDK's `_shims` module in the bundle (D-076). The SDK's Node shim
 * brings ajv, nearly 300 KB, to check JSON Schema in two places Clara never reaches: a
 * client's answer to elicitation, which Clara never asks for, and `fromJsonSchema`, which it
 * never calls. This one refuses instead of checking, so a later change that reaches either
 * fails loudly rather than letting unchecked input through.
 */
import process from 'node:process';

export const NO_SCHEMA_CHECKS =
  'Clara checks no JSON Schema over MCP: it never asks the client for input.';

export class DefaultJsonSchemaValidator {
  getValidator(
    _schema: unknown,
  ): (input: unknown) => { valid: false; data: undefined; errorMessage: string } {
    return () => ({ valid: false, data: undefined, errorMessage: NO_SCHEMA_CHECKS });
  }
}

export { process };
