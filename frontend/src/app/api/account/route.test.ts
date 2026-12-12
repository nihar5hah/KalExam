import { getStorage } from "firebase-admin/storage";

import { DELETE } from "@/app/api/account/route";
import { getAdminAuth, getAdminFirestore } from "@/lib/firebase-admin";
import { countRunningJobs } from "@/lib/firestore/strategy-jobs";

jest.mock("firebase-admin/storage", () => ({ getStorage: jest.fn() }));
jest.mock("@/lib/firebase-admin", () => ({ getAdminAuth: jest.fn(), getAdminFirestore: jest.fn() }));
jest.mock("@/lib/firestore/strategy-jobs", () => ({ countRunningJobs: jest.fn() }));

const deleteFiles = jest.fn();
const deleteUser = jest.fn();
const recursiveDelete = jest.fn();
const verifyIdToken = jest.fn();
const user = { collection: (name: string) => name };
const doc = jest.fn(() => user);

function request(scope: string) {
  return new Request(`https://local.invalid/api/account?scope=${scope}`, { method: "DELETE", headers: { Authorization: "Bearer fixture" } });
}

beforeEach(() => {
  jest.clearAllMocks();
  process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET = "demo.invalid";
  verifyIdToken.mockResolvedValue({ uid: "student", auth_time: Date.now() / 1000 });
  (getAdminAuth as jest.Mock).mockReturnValue({ verifyIdToken, deleteUser });
  (getStorage as jest.Mock).mockReturnValue({ bucket: () => ({ deleteFiles }) });
  (getAdminFirestore as jest.Mock).mockReturnValue({ collection: () => ({ doc }), recursiveDelete });
  jest.mocked(countRunningJobs).mockResolvedValue(0);
});

it("keeps preferences and login when only study data was requested", async () => {
  expect((await DELETE(request("study"))).status).toBe(204);
  expect(doc).toHaveBeenCalledWith("student");
  expect(deleteFiles).toHaveBeenCalledWith({ prefix: "users/student/" });
  expect(recursiveDelete.mock.calls.flat()).toEqual(["strategyJobs", "strategies", "studySessions"]);
  expect(deleteUser).not.toHaveBeenCalled();
});

it("stops before any deletion for stale authentication or an active job", async () => {
  verifyIdToken.mockResolvedValueOnce({ uid: "student", auth_time: 1 });
  expect((await DELETE(request("account"))).status).toBe(401);
  jest.mocked(countRunningJobs).mockResolvedValueOnce(1);
  expect((await DELETE(request("account"))).status).toBe(409);
  expect(deleteFiles).not.toHaveBeenCalled();
  expect(recursiveDelete).not.toHaveBeenCalled();
  expect(deleteUser).not.toHaveBeenCalled();
});

it("keeps login available to retry a partial deletion", async () => {
  recursiveDelete.mockRejectedValueOnce(new Error("offline"));
  expect((await DELETE(request("account"))).status).toBe(500);
  expect(deleteUser).not.toHaveBeenCalled();
  expect((await DELETE(request("account"))).status).toBe(204);
  expect(recursiveDelete).toHaveBeenCalledWith(user);
  expect(deleteUser).toHaveBeenCalledWith("student");
});
