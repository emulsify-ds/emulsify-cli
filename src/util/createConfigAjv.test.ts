import { Ajv } from 'ajv';

const ajv = new Ajv();

it.each(['emulsifyProjectConfig', 'system', 'variant'])(
  '%s.json conforms to its declared JSON Schema standard',
  async (name) => {
    const { default: schema } = await import(`../schemas/${name}.json`, {
      with: { type: 'json' },
    });
    expect(ajv.validateSchema(schema, true)).toBe(true);
  },
);
