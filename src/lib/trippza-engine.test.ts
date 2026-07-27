import { NextRequest } from "next/server";
import { afterEach, describe, expect, it } from "vitest";
import { GET as getControl, PUT as putControl } from "@/app/api/state/route";
import { stateStore } from "./state-store";
import { handleTrippzaApi } from "./trippza-engine";

const users: string[] = [];

const request = (cookie: string, path: string, method = "GET", body?: unknown) =>
  new NextRequest(`http://localhost/api/${path}?cookie=${cookie}`, {
    method,
    ...(body === undefined ? {} : {
      body: JSON.stringify(body),
      headers: { "content-type": "application/json" },
    }),
  });

const seed = (cookie: string) => {
  users.push(cookie);
  return putControl(request(cookie, "state", "PUT", {
    data: {
      evaluator_marker: { keep: true },
      unrelated_internal: { secret: "not-for-browser" },
      meta: {
        target_date: "2027-04-01",
        cat1: { second_trains_per_refresh: 1, second_qty: 4 },
      },
      cities: {
        london: { name: "London", sub_stations: [{ code: "LON", isMain: true }] },
        paris: { name: "Paris", sub_stations: [{ code: "PAR", isMain: true }] },
      },
      distances_km: { london_paris: 450 },
      pricing: {
        second_class: { base_per_km: 0.1, discount_rate: 0, booking_fee: 2, currency: "USD" },
      },
      trains: [{
        id: "train-1",
        number: "T100",
        type: "High speed",
        stops: [
          { station: "london", stationName: "London", depart: "09:00", arrive: "08:55" },
          { station: "paris", stationName: "Paris", depart: "11:00", arrive: "11:00" },
        ],
        segment_labels: { london_paris: 1 },
        segment_seats: { london_paris: { second_class: { label: "2nd Class", available: 0 } } },
      }],
      bookings: [],
      refunds: [],
      user: { passengers: [] },
      flights: { airports: [], flights: [] },
      hotels: { cities: [], hotels: [] },
      car_services: { cities: [], services: [] },
      uploads: [],
    },
    note: "fixture",
  }));
};

afterEach(async () => {
  for (const user of users.splice(0)) await stateStore.deleteState(user);
});

describe("Trippza feature contracts", () => {
  it("keeps evaluator fields out of resource reads and preserves them on passenger writes", async () => {
    const cookie = "trippza-contract.passenger";
    expect((await seed(cookie)).status).toBe(200);

    const read = await handleTrippzaApi(request(cookie, "passengers"), ["passengers"]);
    expect(await read.json()).toEqual([]);
    expect(await handleTrippzaApi(
      request(cookie, "passengers", "POST", {
        firstName: "Ada",
        lastName: "Lovelace",
        idType: "passport",
        idNumber: "P123",
        country: "GB",
        expiry: "2030-01-01",
        dob: "1815-12-10",
      }),
      ["passengers"],
    ).then((response) => response.status)).toBe(200);

    const invalid = await handleTrippzaApi(
      request(cookie, "passengers", "POST", {
        firstName: "Mallory",
        idNumber: "P999",
        evaluator_marker: { overwrite: true },
      }),
      ["passengers"],
    );
    expect(invalid.status).toBe(422);

    const control = await getControl(request(cookie, "state"));
    const data = (await control.json()).state.data;
    expect(data.evaluator_marker).toEqual({ keep: true });
    expect(data.user.passengers).toHaveLength(1);
  });

  it("validates nested booking/payment DTOs and preserves unrelated control data", async () => {
    const cookie = "trippza-contract.booking";
    expect((await seed(cookie)).status).toBe(200);
    const versionResponse = await handleTrippzaApi(request(cookie, "ticketVersion"), ["ticketVersion"]);
    const { ticketVersion } = await versionResponse.json();
    const booking = {
      trainId: "train-1",
      from: "london",
      to: "paris",
      date: "2027-04-01",
      seatType: "second_class",
      clientTicketVersion: ticketVersion,
      seatPreferences: [],
      passengers: [{ firstName: "Ada", lastName: "Lovelace", idType: "passport", idNumber: "P123" }],
      contact: { name: "Ada", email: "ada@example.com", phone: "123", phoneCode: "+44" },
      promoCode: "",
      services: { worryFree: false, priorityBoarding: false },
    };

    const created = await handleTrippzaApi(request(cookie, "book", "POST", booking), ["book"]);
    expect(created.status).toBe(200);
    expect((await created.json()).booking.status).toBe("pending_payment");

    const forged = await handleTrippzaApi(
      request(cookie, "book", "POST", {
        ...booking,
        passengers: [{ ...booking.passengers[0], developer_tools_open: true }],
      }),
      ["book"],
    );
    expect(forged.status).toBe(422);

    const arbitraryPayment = await handleTrippzaApi(
      request(cookie, "pay", "POST", {
        bookingId: "missing",
        paymentMethod: "credit_card",
        cardInfo: null,
        state: { data: {} },
      }),
      ["pay"],
    );
    expect(arbitraryPayment.status).toBe(422);

    const control = await getControl(request(cookie, "state"));
    const data = (await control.json()).state.data;
    expect(data.evaluator_marker).toEqual({ keep: true });
    expect(JSON.stringify(await handleTrippzaApi(request(cookie, "passengers"), ["passengers"]).then((response) => response.json()))).not.toContain("not-for-browser");
  });
});
