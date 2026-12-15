import { expect, test } from "vitest";
import { ticketLabel } from "./types";

test("submitted tickets use a middle dot between the number and the title", () => {
  expect(
    ticketLabel({ id: 8, ticket_number: "20261211-8", title: "交通費" }),
  ).toBe("#20261211-8 · 交通費");
});
