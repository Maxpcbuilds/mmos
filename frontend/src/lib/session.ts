// Session boundary: auth is an httpOnly cookie the backend owns; the frontend's one
// duty is wiping the react-query cache so one account's data never renders for the next.
import { queryClient } from "./queryClient";
import { apiPost, refreshCsrf } from "./api";

// Call after every successful login/signup.
export function beginSession(): void {
  queryClient.clear();
  refreshCsrf(); // sign-in issued a new security token; fetch it now so the first save doesn't wait
}

// Call from every sign-out control; the hard redirect resets all in-memory state.
export async function endSession(redirectTo: string = "/login"): Promise<void> {
  await apiPost("/auth/logout");
  await queryClient.cancelQueries();
  queryClient.clear();
  window.location.assign(redirectTo);
}

export async function changeBusiness(path: string, body: unknown): Promise<void> {
  await queryClient.cancelQueries();
  await apiPost(path, body);
  queryClient.clear();
  window.location.assign('/app/overview');
}
