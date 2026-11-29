import { APIError } from "better-auth/api";

export const USER_DATA_DELETE_FAILED = {
  code: "USER_DATA_DELETE_FAILED",
  message: "The account was not deleted, but some of its data may already be gone. Try again to finish deleting it.",
};

// The one call both account-deletion paths make into the app's deleteUserData (src/app/user-data.ts): the self-delete hook and the admin guard's
// `deleteUserData` option in auth.ts, last before Better Auth removes any row. Any error refuses the deletion with its own code, so the user stays.
// Imported on use: auth.ts loads at startup and at build, where the app's own imports (the database) do not exist yet.
export async function deleteUserDataOrRefuse(userId: string): Promise<void> {
  try {
    const { deleteUserData } = await import("./app/user-data");
    await deleteUserData(userId);
  } catch (e) {
    console.error(`app data deletion failed for ${userId}`, e);
    throw APIError.from("INTERNAL_SERVER_ERROR", USER_DATA_DELETE_FAILED);
  }
}
