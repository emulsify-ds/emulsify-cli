import { Ajv, type SchemaObject } from 'ajv';

/** Our bundled schemas are checked against the meta-schema in tests. */
export default function createConfigAjv(
  variantSchema: SchemaObject,
  { allErrors = false } = {},
) {
  return new Ajv({
    allErrors,
    code: { optimize: false },
    meta: false,
    validateSchema: false,
  }).addSchema(variantSchema, 'variant.json');
}
