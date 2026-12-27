/** One empty workspace whose only member is the journey's signed-in person. Refuses a store that is already in use. */
import { db, save } from "@/lib/db/store";

const person = process.env.JOURNEY_PERSON, at = new Date().toISOString();
if (!person || !process.env.ZENITH_DATA) throw new Error("JOURNEY_PERSON and ZENITH_DATA are required.");
const store = db();
if (store.workspaces.length) throw new Error("This store already holds a workspace.");
store.workspaces.push({ id: "ws-journey", name: "Acme", slug: "acme", createdAt: at });
store.members.push({ id: person, name: "Alex Doe", email: "alex@example.test", workspaceId: "ws-journey", role: "admin" });
save();
