export declare function rNum(v: string | undefined): number;
export declare function evaluateAnchor(
  anchor: string,
  meta: { contractVersion: string; compatibleSince: string; breakingChanges: string[] },
): { state: 'latest' | 'behind' | 'invalid' };
