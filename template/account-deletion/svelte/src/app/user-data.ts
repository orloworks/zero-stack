// Put app-owned per-user data here: delete the rows (and anything else) your app keeps for this user.
// Both account-deletion paths call it, self-delete and the admin's remove user, after the subscription cancel and the file purge and before Better Auth
// removes the user, their sessions or their sign-in. Throw to stop the deletion: the account stays and the page says the deletion failed, so make a retry safe.
// A table that references user.id with onDelete: "cascade" needs nothing here. Loaded only when a deletion runs, so top-level imports of void/db are fine.
export async function deleteUserData(_userId: string): Promise<void> {}
