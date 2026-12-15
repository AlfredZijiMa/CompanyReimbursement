import { Line } from "./types";

const categories: Record<string, [string, string]> = {
  transport: ["Transport / car", "交通／用車"],
  meal: ["Meal", "餐費"],
  hotel: ["Accommodation", "住宿"],
  airfare: ["Airfare", "機票"],
  rail: ["Rail", "鐵路"],
  transit: ["Public transport", "公共交通"],
  taxi: ["Taxi / ride-hailing", "的士／網約車"],
  transfer: ["Business transfer", "業務接駁"],
  parking: ["Parking", "泊車"],
  toll: ["Road toll", "路費"],
  fuel: ["Business share of fuel", "因公油費"],
  supplies: ["Exhibition supplies / water / data", "展覽物資／飲用水／數據"],
  visa: ["Business visa / permit", "商務簽證"],
  entertainment: ["Client entertainment", "客戶宴請"],
  personal: ["Personal expense", "私人開支"],
  car: ["Other business car expense", "其他公務用車開支"],
  other: ["Other", "其他"],
};
const travelModes: Record<
  string,
  { label: [string, string]; guidance: [string, string] }
> = {
  driving: {
    label: ["Driving", "自駕"],
    guidance: ["Claim fuel costs for this trip.", "請申報本次行程的油費。"],
  },
  high_speed_rail: {
    label: ["High-speed rail", "高鐵"],
    guidance: ["Claim the high-speed rail fare.", "請申報高鐵車票費用。"],
  },
  air: {
    label: ["Air travel", "飛機"],
    guidance: ["Claim the airfare.", "請申報機票費用。"],
  },
  train: {
    label: ["Train", "火車"],
    guidance: ["Claim the train fare.", "請申報火車車票費用。"],
  },
  other: {
    label: ["Other transport", "其他交通"],
    guidance: [
      "Claim the fare for other transport, such as a bus.",
      "請申報巴士或其他交通工具的車費。",
    ],
  },
};
const destinations: Record<string, string> = {
  USA: "美國",
  Sharjah: "沙迦",
  Italy: "意大利",
  Japan: "日本",
  Taiwan: "台灣",
  Thailand: "泰國",
  Mainland: "中國內地",
  Other: "其他",
};
const cities =
  "北京 上海 廣州 深圳 杭州 南京 蘇州 寧波 廈門 青島 天津 重慶 成都 武漢 西安 長沙 東莞 佛山 珠海 中山".split(
    " ",
  );

export function TripEvidence({ line, zh }: { line: Line; zh: boolean }) {
  const t = line.trip;
  if (!t) return null;
  const details = [
    t.category === "transport" &&
      travelModes[t.travel_mode] &&
      (zh ? "交通方式：" : "Travel mode: ") +
        travelModes[t.travel_mode].label[zh ? 1 : 0],
    t.destination && (zh ? destinations[t.destination] : t.destination),
    t.city,
    t.room,
    t.meal &&
      {
        breakfast: zh ? "早餐" : "Breakfast",
        lunch: zh ? "午餐" : "Lunch",
        dinner: zh ? "晚餐" : "Dinner",
      }[t.meal],
    t.context &&
      {
        local: zh ? "目的地" : "At destination",
        flight: zh ? "香港航班日" : "Hong Kong flight day",
        rail: zh ? "香港高鐵日" : "Hong Kong rail day",
        travel: zh ? "目的地交通日" : "Destination travel day",
      }[t.context],
    t.diners &&
      (zh ? "用餐人員 " : "Diners ") + t.diners + " (" + (t.count || "1") + ")",
    t.nights && (zh ? "晚數 " : "Nights ") + t.nights,
    t.journey_date,
    t.direction === "arrival"
      ? zh
        ? "抵達"
        : "Arrival"
      : t.direction === "departure"
        ? zh
          ? "出發"
          : "Departure"
        : "",
    t.journey_time,
    t.receipt_time && (zh ? "收據時間 " : "Receipt time ") + t.receipt_time,
    t.shared && (zh ? "分攤餐費" : "Shared meal"),
    t.overlap && (zh ? "規則重疊" : "Overlapping meal rules"),
    t.provided && (zh ? "已提供膳食" : "Meal provided"),
    t.exception && (zh ? "特殊情況" : "Exception"),
    t.business_km && (zh ? "公務里程 " : "Business km ") + t.business_km,
    t.total_km && (zh ? "總里程 " : "Total km ") + t.total_km,
    t.rail_class &&
      (t.rail_class === "standard"
        ? zh
          ? "二等座"
          : "Second class"
        : zh
          ? "其他座位等級"
          : "Other seat class"),
    t.notes,
  ];
  return <small>{details.filter(Boolean).join(" · ")}</small>;
}

export function TripResult({ line, zh }: { line: Line; zh: boolean }) {
  const a = line.assessment;
  if (!a) return null;
  return (
    <small>
      {categories[line.trip?.category || "other"]?.[zh ? 1 : 0]} ·{" "}
      {a.eligible === null
        ? zh
          ? "須由會計覆核金額"
          : "Pending Accounting review"
        : (zh ? "上限內金額" : "Within cap") + " HKD " + a.eligible}
      {a.cap && (
        <>
          {" "}
          · {zh ? "上限" : "Limit"} {a.currency} {a.cap}
        </>
      )}
      {a.reason === "window" &&
        (zh ? " · 不符合交通日用餐時段" : " · Outside travel-day meal window")}
      {a.reason === "excluded" && (zh ? " · 不予報銷" : " · Ineligible")}
    </small>
  );
}

export function TripFields({
  line,
  claimant,
  zh,
  onChange,
}: {
  line: Line;
  claimant: string;
  zh: boolean;
  onChange: (trip: Record<string, string>) => void;
}) {
  const t = line.trip || {};
  const simple = ["meal", "hotel", "transport", "other"];
  if (t.category && !simple.includes(t.category)) simple.push(t.category);
  const set = (key: string, value: string) => onChange({ ...t, [key]: value });
  const select = (
    label: string,
    value: string,
    options: Record<string, string>,
    change: (value: string) => void,
  ) => (
    <label>
      {label}
      <select
        aria-label={label}
        value={value || ""}
        onChange={(e) => change(e.target.value)}
      >
        <option value="">{zh ? "請選擇" : "Select…"}</option>
        {Object.entries(options).map(([id, name]) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
  const rateOptions = Object.fromEntries(
    Object.entries(destinations).map(([k, v]) => [k, zh ? v : k]),
  );
  const hkDay = t.category === "meal" && ["flight", "rail"].includes(t.context);
  if (t.category === "meal")
    Object.assign(rateOptions, {
      flight: zh ? "香港航班日" : "Hong Kong flight day",
      rail: zh ? "香港高鐵日" : "Hong Kong rail day",
    });
  return (
    <div>
      {select(
        zh ? "開支類別 *" : "Expense category *",
        t.category,
        Object.fromEntries(simple.map((k) => [k, categories[k][zh ? 1 : 0]])),
        (value) =>
          onChange(
            value === "meal"
              ? {
                  category: value,
                  diners: claimant,
                  count: "1",
                  context: "local",
                }
              : { category: value },
          ),
      )}
      {t.category === "transport" && (
        <>
          {select(
            zh ? "交通方式（選填）" : "Travel mode (optional)",
            t.travel_mode,
            Object.fromEntries(
              Object.entries(travelModes).map(([key, mode]) => [
                key,
                mode.label[zh ? 1 : 0],
              ]),
            ),
            (value) => set("travel_mode", value),
          )}
          {travelModes[t.travel_mode] && (
            <p>{travelModes[t.travel_mode].guidance[zh ? 1 : 0]}</p>
          )}
        </>
      )}
      {(t.category === "meal" || t.category === "hotel") && (
        <div className="trip-location">
          {select(
            t.category === "meal"
              ? zh
                ? "用餐地點或香港交通日"
                : "Meal location or Hong Kong travel day"
              : zh
                ? "住宿地點"
                : "Hotel destination",
            hkDay ? t.context : t.destination,
            rateOptions,
            (value) => {
              const day = value === "flight" || value === "rail";
              onChange({
                ...t,
                context: t.category === "meal" ? (day ? value : "local") : "",
                destination: day ? "" : value,
                city: "",
              });
            },
          )}
          {!hkDay &&
            t.destination === "Mainland" &&
            select(
              zh ? "城市" : "City",
              t.city,
              {
                ...Object.fromEntries(cities.map((c) => [c, c])),
                Other: zh ? "其他內地城市" : "Other Mainland city",
              },
              (value) => set("city", value),
            )}
          {t.category === "hotel" && t.destination === "Mainland" && (
            <label>
              {zh ? "晚數" : "Nights"}
              <input
                type="number"
                min="1"
                max="9999"
                value={t.nights ?? "1"}
                placeholder="1"
                onChange={(e) => set("nights", e.target.value)}
              />
            </label>
          )}
        </div>
      )}
      {t.category === "meal" && (
        <>
          <fieldset className="trip-choices">
            <legend>{zh ? "餐別" : "Meal"}</legend>
            <div>
              {Object.entries({
                breakfast: zh ? "早餐" : "Breakfast",
                lunch: zh ? "午餐" : "Lunch",
                dinner: zh ? "晚餐" : "Dinner",
              }).map(([key, label]) => (
                <label key={key}>
                  <input
                    type="radio"
                    name={line.id + "-meal"}
                    checked={t.meal === key}
                    onChange={() => set("meal", key)}
                  />
                  {label}
                </label>
              ))}
            </div>
          </fieldset>
          <label className="check">
            <input
              type="checkbox"
              checked={t.shared === "yes" || Number(t.count) > 1}
              onChange={(e) =>
                onChange({
                  ...t,
                  shared: e.target.checked ? "yes" : "",
                  count: e.target.checked ? "2" : "1",
                  diners: claimant,
                })
              }
            />
            {zh ? "多人分攤餐費" : "Shared meal"}
          </label>
          {(t.shared === "yes" || Number(t.count) > 1) && (
            <label>
              {zh ? "用餐人數" : "Number of diners"}
              <input
                type="number"
                min="2"
                max="9999"
                value={t.count || ""}
                onChange={(e) =>
                  onChange({ ...t, count: e.target.value, shared: "yes" })
                }
              />
            </label>
          )}
        </>
      )}
    </div>
  );
}
