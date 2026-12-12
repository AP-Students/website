/** Local publication lets reviewers browse the porting course without a staff session. */
export function canViewPorting(
  access: string | undefined,
  isPublic: boolean | undefined,
  localFirebase: boolean,
): boolean {
  return access === "admin" || access === "member" || access === "grader" ||
    (localFirebase && isPublic === true);
}
