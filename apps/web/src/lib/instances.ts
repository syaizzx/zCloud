export interface PanelUser {
  name: string;
  email: string;
  role: 'ADMIN' | 'CUSTOMER';
}

export interface Instance {
  id: string;
  name: string;
  engineId: string;
  runtime: string;
}

export interface InstanceDetails {
  user: PanelUser;
  instance: Instance;
  observed: {
    status: string;
    health: string | null;
    configured_cpu_milli?: number;
    configured_memory_mib?: number;
  } | null;
  usage: { CPUPerc?: string; MemUsage?: string; MemPerc?: string } | null;
  whatsapp: { state: string } | null;
}

export interface Pairing {
  state: string;
  stage?: string;
  code?: string;
  qr?: string;
  expiresAt?: number;
  pairingFailure?: { reason: string; statusCode?: number };
}

export async function panelRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { cache: 'no-store', ...init });
  const data = await response.json().catch(() => ({})) as T & { error?: string };
  if (!response.ok) throw Object.assign(new Error(data.error ?? 'Permintaan gagal.'), { status: response.status });
  return data;
}
