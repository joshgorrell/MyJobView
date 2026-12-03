export type TechsafeCallback = {
  action: 'callback';
  state: string | null;
  code: string | null;
  error: string | null;
};

export function takeTechsafeCallback(url: URL): TechsafeCallback | null;
