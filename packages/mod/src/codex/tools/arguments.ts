// What a model's call gives a tool. Codex passes on whatever the model wrote, whatever the schema says,
// so each is read as what it should be, or as not given.

type Args = Record<string, unknown>;

export const textIn = (args: Args, name: string): string | undefined => {
  const value = args[name];
  return typeof value === "string" ? value : undefined;
};

export const textsIn = (args: Args, name: string): string[] => {
  const value = args[name];
  return (Array.isArray(value) ? value : [value]).filter((v): v is string => typeof v === "string" && v !== "");
};
