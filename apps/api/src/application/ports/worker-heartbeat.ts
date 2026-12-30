export interface WorkerHeartbeat {
  heartbeat(workerId: string): Promise<void>;
  unregister(workerId: string): Promise<boolean>;
}
