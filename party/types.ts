export interface Storage {
  get<T>(key: string): Promise<T | undefined>;
  put<T>(key: string, value: T): Promise<void>;
  setAlarm(time: number | Date): Promise<void>;
  getAlarm(): Promise<number | null>;
  deleteAlarm(): Promise<void>;
}

export interface Connection<S = unknown> {
  id: string;
  state: S | null;
  setState(s: S): unknown;
  send(msg: string): void;
  close(code?: number, reason?: string): void;
}

export interface ConnectionContext {
  request: Request;
}

export interface Room {
  readonly id: string;
  storage: Storage;
  getConnections(): Iterable<Connection>;
}
