import { useEffect, useState, type ReactNode } from "react";
import { useParams } from "react-router-dom";
import { AdminMenuList, AddPersonPage } from "../screens/Admin";
import type { SiteRow } from "../lib/types";
import { composeButtonClass } from "../lib/buttonStyles";
import { CLOCK_OUT_SAVED, SUCCESS_TOAST_MS, successToast, visibleEndNotice, type EndNotice } from "../lib/serviceFlow";
import { FRESH_OFFLINE, assessFreshStart } from "../lib/freshPractice";
import { MILK_LOCK_NOT_NEEDED_OK } from "../lib/milkLock";
import { correctionGlance } from "../lib/correctionGlance";
import { CorrectionGlanceView } from "../screens/CorrectionGlance";
import { TodayView } from "../screens/Home";
import { PayPeriodDetailView } from "../screens/Payroll";
import { SiteChecks } from "../screens/Charges";
import { sitePickAll, type SitePick } from "../lib/charges";
import { PAY_SITE_FILTER_NOTE, payLineVisible, type PayLineSites } from "../lib/paySiteView";
import { money } from "../lib/pay";
import { sumMoney } from "../lib/payPeriod";
import { LowOutListView, ReorderBanner, StockGlanceView, WarehouseListView } from "../screens/stockViews";
import { toWarehouseRow } from "../lib/stockGlance";
import { PreviewTabs } from "../navIcons";
import { ModeSwitchView } from "../modeSwitch";
import { BackLink, Button, Card, CheckItem, Field, FreshPracticeDialog, MilkStepCard, PinPad, PracticeBanner, Screen, Title, inputClass } from "../ui";

const sites: SiteRow[] = [
  {
    id: "sinai",
    name: "Mount Sinai Hospital",
    short_name: "Sinai",
    model_id: "s35",
    serial: null,
    cadence: "daily",
    opening_time: null,
    active: true,
    is_sandbox: false,
    models: null,
  },
  {
    id: "uoft",
    name: "UofT Sidney Smith",
    short_name: "UofT",
    model_id: "s22",
    serial: null,
    cadence: "mwf",
    opening_time: "10:00",
    closing_time: "17:30",
    soft_prefer_before: "11:00",
    soft_prefer_after: "15:00",
    active: true,
    is_sandbox: false,
    models: null,
  },
];

export default function PreviewApp() {
  const { screen = "login" } = useParams();
  useEffect(() => {
    const practice = screen === "checklist" || screen === "checklist-open" || screen === "training" || screen.endsWith("-practice") || screen === "switch";
    document.documentElement.dataset.mode = practice ? "practice" : "live";
  }, [screen]);

  if (screen === "login") {
    return (
      <Screen>
        <Title sub="Tap your name.">KioskOps</Title>
        <div className="grid gap-3">
          {["Michael", "Kajsa"].map((name) => (
            <button key={name} type="button" className="min-h-12 rounded-2xl bg-white px-4 text-left text-lg font-semibold ring-1 ring-stone-200">
              {name}
            </button>
          ))}
        </div>
      </Screen>
    );
  }

  if (screen === "pin") {
    return (
      <Screen>
        <Title sub="Hi Michael. Enter your PIN.">KioskOps</Title>
        <PinPad value="4821" onChange={() => undefined} />
      </Screen>
    );
  }

  if (screen === "toast") return <ToastPreview />;
  if (screen === "correction") return <CorrectionPreview />;
  if (screen === "stock-detail") return <StockPreview />;
  if (screen === "milk-flag") return <MilkFlagPreview />;

  if (screen === "checklist" || screen === "checklist-open") {
    return <ChecklistPreview showOpen={screen === "checklist-open"} />;
  }

  if (screen === "home-one" || screen === "home-two" || screen === "home-none") return <HomeLook screen={screen} />;
  if (screen === "stock-tech") return <StockTechLook />;
  if (screen === "stock-admin") return <StockAdminLook />;
  if (screen === "dupont") return <DupontLook />;
  if (screen === "low-out") return <LowOutLook />;
  if (screen === "flag") return <FlagLook />;
  if (screen === "pay-now") return <PayNowLook />;
  if (screen === "pay-past") return <PayPastLook />;
  if (screen === "schedule") return <ScheduleLook />;
  if (screen === "stock") return <StockLook />;
  if (screen === "learn") return <LearnLook />;
  if (screen === "pay") return <PayLook />;
  if (screen === "payroll") return <PayrollLook />;
  if (screen === "admin-live") return <AdminLook mode="live" />;
  if (screen === "admin-open") return <AdminLook mode="live" startOpen="People" />;
  if (screen === "admin-practice") return <AdminLook mode="practice" />;
  if (screen === "home-practice") return <HomePracticeLook />;
  if (screen === "payroll-practice") return <PayrollPracticeLook />;
  if (screen === "switch") return <SwitchLook />;
  if (screen === "charges") return <ChargeLook />;

  if (screen === "training") {
    return (
      <Screen>
        <PracticeBanner show />
        <Title sub="Series 3.5 E">Training</Title>
        <p className="mb-4 rounded-2xl bg-amber-50 px-3 py-2 text-sm font-medium text-amber-950">
          Read the guide, then take the quiz.
        </p>
        <section className="rounded-3xl bg-white p-4 shadow-sm ring-1 ring-black/5">
          <h2 className="font-semibold">Why</h2>
          <p className="mt-2 text-sm leading-relaxed text-stone-700">
            Prep comes before milk cleaning because touching the Cameo aborts the cleaning. It is about 11 minutes.
            Turn all three powder spouts back down, or powder drinks come out as hot water.
          </p>
        </section>
      </Screen>
    );
  }

  return <AddPersonPage preview previewSites={sites} />;
}

function CorrectionPreview() {
  const glance = correctionGlance({
    serviceDate: "2026-11-05",
    startAt: "2026-11-05T23:02:00.000Z",
    endAt: "2026-11-05T23:23:00.000Z",
    requestedStart: null,
    requestedEnd: "2026-11-06T00:02:00.000Z",
  });
  return (
    <Screen>
      <Title sub="Approve from the lengths, not the timestamps.">Corrections</Title>
      <Card>
        <CorrectionGlanceView glance={glance} who="Kajsa · RBC" reason="Left at 7, the end time was the arrival." status="pending" />
      </Card>
    </Screen>
  );
}

function StockPreview() {
  return (
    <Screen>
      <Title sub="Live stock. Dupont is the warehouse. A site is what is there.">Stock</Title>
      <Card>
        <h2 className="font-semibold">Add, take, or recount one item</h2>
        <p className="mt-1 text-sm text-stone-600">Place remembered — pick an item, enter quantity, save.</p>
        <p className="mt-3 text-base font-semibold">12 oz hot cups</p>
        <p className="text-sm text-stone-600">Where: Dupont · Enter as: sleeve (50 cups)</p>
        <p className="mt-2 text-sm font-medium text-stone-700">Saves as 1 sleeve of 50 = 50 cups</p>
        <p className="mt-2 text-sm text-stone-600">On hand here: 1050 cups (1 box + 1 sleeve)</p>
        <p className="mt-2 text-sm text-stone-600">
          Reorder below 1 box (1000 cups) · target 2 boxes (2000 cups) · Count in cups.
        </p>
        <Button className="mt-3">Save</Button>
      </Card>
      <Card className="mt-3">
        <p className="font-semibold">Oat milk</p>
        <p className="text-sm text-amber-900">Reorder below 2 boxes (12 cartons) · target 3 boxes (18 cartons) · below reorder now</p>
      </Card>
      <Card className="mt-3">
        <p className="font-semibold">12 oz cold cups</p>
        <p className="text-sm font-medium text-amber-900">Phase-out · sell-through only (no reorder)</p>
      </Card>
    </Screen>
  );
}

function MilkFlagPreview() {
  return (
    <Screen>
      <Title sub="2026-11-13">Today</Title>
      <div className="grid gap-3">
        <div className="rounded-3xl bg-white p-5 shadow-sm ring-1 ring-black/5">
          <div className="text-xl font-semibold">UofT</div>
          <div className="mt-2 text-base font-semibold text-stone-800">Due today</div>
          <p className="mt-1 text-sm text-stone-500">Best before 11am or after 3pm</p>
          <p className="mt-1 text-sm font-medium text-amber-900">Buy milk on the way</p>
        </div>
        <div className="rounded-3xl bg-white p-5 shadow-sm ring-1 ring-black/5">
          <div className="text-xl font-semibold">Sinai</div>
          <div className="mt-2 text-base font-semibold text-stone-800">Due today</div>
        </div>
      </div>
    </Screen>
  );
}

function ToastPreview() {
  const [endNotice, setEndNotice] = useState<EndNotice | null>(null);
  const [leaveAsk, setLeaveAsk] = useState(false);
  const shown = visibleEndNotice(endNotice, leaveAsk);

  useEffect(() => {
    if (!successToast(endNotice)) return;
    const timer = window.setTimeout(() => setEndNotice(null), SUCCESS_TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [endNotice]);

  return (
    <Screen>
      <Title sub="Pause toast must not cover this">Incomplete today</Title>
      <button
        type="button"
        className="min-h-12 rounded-2xl bg-white px-4 font-semibold ring-1 ring-stone-200"
        onClick={() => setEndNotice({ kind: "saved", iso: "2026-11-06T04:45:00.000Z" })}
      >
        Pause servicing
      </button>
      <button
        type="button"
        className="mt-2 min-h-12 rounded-2xl bg-white px-4 font-semibold ring-1 ring-stone-200"
        onClick={() => {
          setEndNotice((current) => (successToast(current) ? null : current));
          setLeaveAsk(true);
        }}
      >
        Incomplete today
      </button>
      {leaveAsk ? (
        <div className="fixed inset-0 z-40 flex items-end bg-black/40 p-4" role="dialog" aria-modal="true" aria-labelledby="leave-title">
          <div className="mx-auto w-full max-w-[480px] rounded-3xl bg-white p-4">
            <h2 id="leave-title" className="text-xl font-semibold">Incomplete today?</h2>
            <p className="mt-2 text-sm text-stone-600">Are you sure? This does not finish the checklist.</p>
            <button type="button" className="mt-3 min-h-12 w-full rounded-2xl bg-[var(--accent)] font-semibold text-white" onClick={() => setLeaveAsk(false)}>
              Go back
            </button>
          </div>
        </div>
      ) : null}
      <div className="fixed inset-x-0 z-30 mx-auto w-full max-w-[480px] px-4" style={{ bottom: "var(--nav-stack)" }} data-toast={shown ? "visible" : "hidden"}>
        {shown?.kind === "saved" ? (
          <p className="mb-2 rounded-2xl bg-amber-100 px-3 py-3 text-base font-semibold text-stone-900 shadow-sm ring-1 ring-amber-300">
            Paused. Clock-out saved at 11:45 PM. {CLOCK_OUT_SAVED}
          </p>
        ) : null}
      </div>
    </Screen>
  );
}

function ChecklistPreview({ showOpen }: { showOpen: boolean }) {
  const [highlight, setHighlight] = useState(showOpen ? "step-pucks" : "");
  const [freshAsk, setFreshAsk] = useState(false);
  const [freshError, setFreshError] = useState("");
  return (
    <Screen>
      <PracticeBanner show />
      <p className="text-sm font-semibold text-[var(--accent)]">Home</p>
      <h1 className="mt-1 text-3xl font-semibold">PRACTICE Sinai</h1>
        <p className="text-stone-600">PRACTICE – Sinai (3.5)</p>
        <Button tone="quiet" className="mt-3 w-full" onClick={() => { setFreshError(""); setFreshAsk(true); }}>
          Start a fresh practice visit
        </Button>
        <div className="mt-3 flex items-center justify-between gap-3 rounded-2xl bg-stone-900 px-3 py-2 text-white">
        <div>
          <p className="text-xs uppercase tracking-wide text-stone-300">Milk cleaning</p>
          <p className="text-2xl font-semibold leading-none" aria-live="polite">12:40</p>
        </div>
        <button type="button" className={composeButtonClass("quiet", "shrink-0 px-3")}>Mark cleaning done</button>
      </div>
      <div className="mt-4 grid gap-2">
        <MilkStepCard
          stepId="step-milk"
          title="Start milk module cleaning"
          minutes={11}
          started={showOpen}
          countedDone={showOpen}
          notNeeded={false}
          startDisabled={showOpen}
          details="Cameo menu button (top middle) → Clean → follow the screen. Leave the module alone until the timer finishes."
          initialDetailsOpen={showOpen}
        />
        <CheckItem
          stepId="step-sign-in"
          title="Sign in to KC Manager: scan your QR code at the kiosk and confirm the site name on the screen"
          detail={null}
          placeholder={null}
          howTo="Hold the phone steady. If the camera misses the code, type the site name from the kiosk bezel."
          state="done"
          initialDetailsOpen={showOpen}
        />
        <CheckItem
          stepId="step-pucks"
          title="Empty pucks, if needed"
          detail="Overdue. It has been 2 or more days since it was emptied."
          placeholder={null}
          overdue
          highlighted={highlight === "step-pucks"}
        />
        <CheckItem
          stepId="step-sensor"
          title="Arm sensor check"
          detail={null}
          placeholder="Pass/fail criteria are being confirmed with KioCafe (Albert Kim). For now, note what you see."
          note={showOpen ? "Left sensor blinked twice, then stayed green." : ""}
          initialNoteOpen={showOpen}
        />
        <CheckItem
          stepId="step-wipe"
          title="Wipe the Cameo"
          detail={null}
          placeholder={null}
          doneLocked={showOpen}
          skipLocked={false}
          lockMessage={showOpen ? MILK_LOCK_NOT_NEEDED_OK : null}
        />
      </div>
      <div className="mt-3 grid gap-2" role="alert">
        <p className="text-sm font-medium text-red-700">Still open. Tap a step to go to it.</p>
        <button
          type="button"
          className="min-h-12 rounded-2xl bg-red-50 px-3 text-left text-base font-semibold text-red-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
          onClick={() => {
            setHighlight("step-pucks");
            const card = document.getElementById("step-pucks");
            card?.scrollIntoView({ behavior: "auto", block: "center" });
            card?.focus({ preventScroll: true });
          }}
        >
          Empty pucks, if needed
        </button>
      </div>
      {freshAsk ? (
        <FreshPracticeDialog
          error={freshError}
          busy={false}
          onClose={() => { setFreshAsk(false); setFreshError(""); }}
          onConfirm={() => {
            const gate = assessFreshStart(false, true, 0);
            setFreshError(gate.message || FRESH_OFFLINE);
          }}
        />
      ) : null}
      <div className="fixed inset-x-0 z-30 mx-auto w-full max-w-[480px] px-4" style={{ bottom: "var(--nav-stack)" }}>
        <div className="grid gap-2">
          <button type="button" className="min-h-12 w-full rounded-2xl bg-[var(--accent)] text-base font-semibold text-white shadow-lg">Complete servicing</button>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className="min-h-12 rounded-2xl bg-white text-base font-semibold text-stone-800 shadow-lg ring-1 ring-stone-200">Pause servicing</button>
            <button type="button" className="min-h-12 rounded-2xl bg-white text-base font-semibold text-stone-800 shadow-lg ring-1 ring-stone-200">Incomplete today</button>
          </div>
        </div>
      </div>
      <nav className="fixed inset-x-0 bottom-0 z-20 border-t border-black/5 bg-[var(--bg)] pb-[env(safe-area-inset-bottom)]">
        <p className="mx-auto max-w-[480px] px-3 pt-1 text-center text-[11px] leading-tight text-stone-500">Build ui-2026-11-15-edit-charges</p>
        <div className="mx-auto grid min-h-16 max-w-[480px] grid-cols-3 text-center text-sm font-semibold">
          <span className="flex min-h-16 items-center justify-center">Home</span>
          <span className="flex min-h-16 items-center justify-center">Training</span>
          <span className="flex min-h-16 items-center justify-center">My time</span>
        </div>
      </nav>
    </Screen>
  );
}

function PreviewChrome({
  mode,
  tab,
  admin = false,
  children,
}: {
  mode: "live" | "practice";
  tab: string;
  admin?: boolean;
  children: ReactNode;
}) {
  return (
    <>
      <div className="mx-auto w-full max-w-[480px] px-4 pt-3">
        <PracticeBanner show={mode === "practice"} />
        <ModeSwitchView mode={mode} onChoose={() => undefined} />
      </div>
      {children}
      <PreviewTabs active={tab} admin={admin} />
    </>
  );
}

function AdminLook({ mode, startOpen = "" }: { mode: "live" | "practice"; startOpen?: string }) {
  return (
    <PreviewChrome mode={mode} tab="Today" admin>
      <Screen>
        <Title sub="Nothing waiting">Admin</Title>
        <AdminMenuList startOpen={startOpen} />
      </Screen>
    </PreviewChrome>
  );
}

function HomePracticeLook() {
  return (
    <PreviewChrome mode="practice" tab="Today">
      <TodayView
        dateLabel="Tue, Dec 1"
        outstanding={[
          { siteId: "ps", shortName: "PRACTICE Sinai", name: "Mount Sinai Hospital", action: "Start visit", detail: "Due today" },
          { siteId: "pu", shortName: "PRACTICE UofT", name: "UofT Sidney Smith", action: "Start visit", detail: "Due today" },
        ]}
        doneToday={[]}
        stockFlags={0}
        coverageOpen={0}
        nextShifts={[]}
        showNext={false}
      />
    </PreviewChrome>
  );
}

function PayrollPracticeLook() {
  return (
    <PreviewChrome mode="practice" tab="Pay" admin>
      <Screen>
        <p className="text-sm font-semibold text-[var(--accent)]">Admin</p>
        <Title sub="Shifts stay hourly. Trips are a flat rate. Reimbursements are listed on their own. A covered shift pays the person who worked it, at their own rate.">
          Weekly pay review
        </Title>
        <div className="mb-4 flex items-center gap-2">
          <Button tone="quiet" className="min-h-12 px-3" aria-label="Previous week">←</Button>
          <div className="min-w-0 flex-1 text-center">
            <p className="font-semibold">Mon Nov 23 – Sun Nov 29</p>
            <input className={`${inputClass} mt-2`} type="date" readOnly value="2026-11-23" aria-label="Jump to a finished week" />
          </div>
          <Button tone="quiet" className="min-h-12 px-3" aria-label="Next week">→</Button>
        </div>
        <div className="grid gap-3">
          <Card>
            <p className="text-lg font-semibold">Peter <span className="ml-2 rounded-full bg-orange-100 px-2 py-0.5 text-xs font-bold uppercase tracking-wide text-orange-900">Sample</span></p>
            <h3 className="mt-3 font-semibold">Shifts</h3>
            <p className="mt-3 font-medium">Mon Nov 23 · PRACTICE Sinai</p>
            <p className="text-sm text-stone-600">60 min · $20.00/hr · $20.00 · Scheduled</p>
            <p className="mt-3 font-medium">Mon Nov 23 · PRACTICE UofT</p>
            <p className="text-sm text-stone-600">45 min · $20.00/hr · $15.00 · Scheduled</p>
            <p className="mt-2 font-semibold">Shifts $140.00</p>
            <h3 className="mt-4 font-semibold">Trips</h3>
            <p className="mt-3 font-medium">Sat Nov 28 · Milk run · PRACTICE Sinai</p>
            <p className="text-sm text-stone-600">$10.00 · SAMPLE milk run · Receipt not in yet</p>
            <p className="mt-2 font-semibold">Trips $10.00</p>
            <h3 className="mt-4 font-semibold">Reimbursements</h3>
            <p className="mt-3 font-medium">SAMPLE milk run</p>
            <p className="text-sm text-stone-600">Sat Nov 28 · $9.98 · Waiting for receipt</p>
            <p className="mt-2 font-semibold">Reimbursements $0.00</p>
            <p className="mt-3 text-lg font-semibold">To pay $150.00</p>
          </Card>
          <Card>
            <p className="text-lg font-semibold">Imran <span className="ml-2 rounded-full bg-orange-100 px-2 py-0.5 text-xs font-bold uppercase tracking-wide text-orange-900">Sample</span></p>
            <h3 className="mt-3 font-semibold">Shifts</h3>
            <p className="mt-2 font-semibold">Shifts $105.00</p>
            <h3 className="mt-4 font-semibold">Trips</h3>
            <p className="mt-3 font-medium">Wed Nov 25 · Warehouse pickup</p>
            <p className="text-sm text-stone-600">$12.00 · SAMPLE warehouse pickup</p>
            <p className="mt-3 font-medium">Thu Nov 26 · Milk run · PRACTICE Sinai, PRACTICE UofT</p>
            <p className="text-sm text-stone-600">$10.00 · SAMPLE milk run · Receipt in</p>
            <p className="mt-2 font-semibold">Trips $22.00</p>
            <h3 className="mt-4 font-semibold">Reimbursements</h3>
            <p className="mt-3 font-medium">SAMPLE milk run</p>
            <p className="text-sm text-stone-600">Thu Nov 26 · $18.47</p>
            <p className="mt-3 font-medium">SAMPLE reimbursement</p>
            <p className="text-sm text-stone-600">Thu Nov 26 · $22.50 · All kiosks</p>
            <p className="mt-2 font-semibold">Reimbursements $40.97</p>
            <p className="mt-3 text-lg font-semibold">To pay $167.97</p>
          </Card>
        </div>
      </Screen>
    </PreviewChrome>
  );
}

function SwitchLook() {
  return (
    <PreviewChrome mode="practice" tab="Today" admin>
      <Screen>
        <Title sub="Practice work stays off live visits and live pay.">Practice or live</Title>
      </Screen>
    </PreviewChrome>
  );
}

function HomeLook({ screen }: { screen: string }) {
  const sinai = { siteId: "sinai", shortName: "Sinai", name: "Mount Sinai Hospital", action: "Start visit", detail: "Due today" };
  const uoft = { siteId: "uoft", shortName: "UofT", name: "UofT Sidney Smith", action: "Continue visit", detail: "Resume this visit." };
  const outstanding = screen === "home-none" ? [] : screen === "home-two" ? [sinai, uoft] : [sinai];
  return (
    <>
      <TodayView
        dateLabel="Mon, Nov 16"
        outstanding={outstanding}
        doneToday={[]}
        stockFlags={screen === "home-one" ? 2 : 0}
        coverageOpen={0}
        nextShifts={screen === "home-none" ? [{ date: "2026-11-18", siteId: "uoft", shortName: "UofT" }] : [{ date: "2026-11-17", siteId: "sinai", shortName: "Sinai" }]}
        showNext={outstanding.length > 0}
      />
      <PreviewTabs active="Today" />
    </>
  );
}

function ScheduleLook() {
  return (
    <Screen>
      <Title sub="Coverage, then the next week of service days.">Schedule</Title>
      <div id="coverage">
        <h2 className="text-xl font-semibold">Coverage requests</h2>
        <Card className="mt-3">
          <h2 className="font-semibold">Request coverage</h2>
          <Field label="Site"><select className={inputClass} defaultValue="sinai"><option value="sinai">Sinai</option></select></Field>
          <Field label="Date"><input className={inputClass} type="date" defaultValue="2026-11-18" readOnly /></Field>
          <Button>Request coverage</Button>
        </Card>
      </div>
      <div className="mt-4 grid gap-2">
        <p className="flex min-h-14 items-center rounded-2xl bg-white px-4 text-lg font-semibold shadow-sm ring-1 ring-black/5">Past visits</p>
        <p className="flex min-h-14 items-center rounded-2xl bg-white px-4 text-lg font-semibold shadow-sm ring-1 ring-black/5">Hours and corrections</p>
      </div>
      <button type="button" className="mt-8 flex min-h-12 w-full items-center justify-between rounded-2xl bg-white px-4 text-left text-lg font-semibold shadow-sm ring-1 ring-black/5" aria-expanded={false}>
        <span>Who is on</span>
        <span className="text-sm font-semibold text-[var(--accent)]">Show</span>
      </button>
      <h2 className="mb-2 mt-8 text-xl font-semibold">Coming up</h2>
      <div className="rounded-3xl bg-white p-4 shadow-sm ring-1 ring-black/5">
        <p className="text-sm font-semibold uppercase tracking-wide text-stone-500">Mon, Nov 16</p>
        <p className="mt-2 flex min-h-12 items-center justify-between text-lg font-semibold">Sinai <span className="text-sm font-semibold text-[var(--accent)]">Open</span></p>
      </div>
      <p className="mt-3 flex min-h-12 items-center justify-center rounded-2xl bg-white text-base font-semibold text-[var(--accent)] ring-1 ring-[var(--accent)]">Show more</p>
      <PreviewTabs active="Schedule" />
    </Screen>
  );
}

function StockLook() {
  return (
    <Screen>
      <Title sub="Counts and flags, in one place.">Stock</Title>
      <Card>
        <h2 className="text-lg font-semibold">Flag an item</h2>
        <p className="mt-1 text-sm text-stone-600">Low or out. One tap here, or on a step during a visit.</p>
        <Field label="Kiosk"><select className={inputClass} defaultValue="sinai"><option>Sinai</option></select></Field>
        <p className="mb-2 text-sm font-medium text-stone-600">Item</p>
        <p className="rounded-2xl bg-white px-4 py-3 font-semibold ring-1 ring-stone-200">Oat milk</p>
        <div className="mt-3 grid grid-cols-3 gap-2">
          <Button tone="quiet">Low</Button>
          <Button tone="quiet">Out</Button>
          <Button tone="quiet">Restocked</Button>
        </div>
        <p className="mt-3 text-sm">Oat milk · low</p>
      </Card>
      <Card className="mt-4">
        <h2 className="font-semibold">Add, take, or recount one item</h2>
        <Field label="Where"><select className={inputClass} defaultValue="sinai"><option>Sinai</option></select></Field>
        <Button>Save</Button>
      </Card>
      <PreviewTabs active="Stock" />
    </Screen>
  );
}

function LearnLook() {
  return (
    <Screen>
      <Title sub="Guides, then a practice visit that never changes live work.">Learn</Title>
      <Card className="mb-5">
        <h2 className="text-lg font-semibold">Practice or live</h2>
        <p className="mt-1 text-sm text-stone-600">Practice visits stay separate from live visits.</p>
        <div className="mt-3"><ModeSwitchView mode="live" onChoose={() => undefined} /></div>
      </Card>
      <h2 className="mb-3 text-xl font-semibold">Guides</h2>
      <div className="rounded-3xl bg-white p-5 shadow-sm ring-1 ring-black/5">
        <div className="text-xl font-semibold">Series 3.5 E</div>
        <div className="text-sm text-stone-600">In training</div>
      </div>
      <PreviewTabs active="Learn" />
    </Screen>
  );
}

function PayLook() {
  return (
    <Screen>
      <div className="mb-4 grid grid-cols-2 gap-2">
        <span className="flex min-h-12 items-center justify-center rounded-2xl bg-[var(--accent)] text-base font-semibold text-white">Shifts</span>
        <span className="flex min-h-12 items-center justify-center rounded-2xl bg-white text-base font-semibold text-stone-800 ring-1 ring-stone-200">Reimbursements</span>
      </div>
      <Title sub="A shift you worked is just a shift you worked.">Your pay</Title>
      <Card>
        <p className="font-semibold">$54.38</p>
        <p className="text-sm text-stone-600">2026-11-09 to 2026-11-15 · paid 2026-11-16 · Paid</p>
        <ul className="mt-2 grid gap-1 text-sm text-stone-700">
          <li>Mon Nov 9 · UofT · 9:05 AM–10:10 AM</li>
          <li>Wed Nov 11 · Sinai · 2:00 PM–3:20 PM</li>
        </ul>
      </Card>
      <PreviewTabs active="Pay" />
    </Screen>
  );
}

const previewPaySites = [
  { id: "sinai", short_name: "Sinai" },
  { id: "uoft", short_name: "UofT" },
  { id: "rbc", short_name: "RBC" },
];

const previewPayLines: {
  key: string;
  section: "Shifts" | "Trips" | "Reimbursements";
  title: string;
  detail: string;
  amount: number;
  sites: PayLineSites;
}[] = [
  { key: "uoft", section: "Shifts", title: "Mon Nov 9 · UofT", detail: "9:05 AM–10:10 AM · 65 min · $22.00/hr · $23.83 · Scheduled", amount: 23.83, sites: { siteIds: ["uoft"] } },
  { key: "sinai", section: "Shifts", title: "Wed Nov 11 · Sinai", detail: "2:00 PM–3:20 PM · 80 min · $22.00/hr · $29.33 · Covered", amount: 29.33, sites: { siteIds: ["sinai"] } },
  { key: "milk", section: "Trips", title: "Wed Nov 11 · Milk run · Sinai, UofT", detail: "$10.00 · Receipt not in yet", amount: 10, sites: { siteIds: ["sinai", "uoft"] } },
  { key: "pickup", section: "Trips", title: "Thu Nov 12 · Warehouse pickup", detail: "$12.00", amount: 12, sites: { siteIds: [], unsited: true } },
  { key: "milk-cost", section: "Reimbursements", title: "Milk run", detail: "Wed Nov 11 · Sinai, UofT · $6.40 · Waiting for receipt", amount: 0, sites: { siteIds: ["sinai", "uoft"] } },
  { key: "cups", section: "Reimbursements", title: "Cups", detail: "Tue Nov 10 · All kiosks · $12.50 · Paid", amount: 12.5, sites: { siteIds: [], allSites: true } },
];

function PayrollLook() {
  const [pick, setPick] = useState<SitePick>({ all: true, siteIds: previewPaySites.map((site) => site.id) });
  const shown = previewPayLines.filter((line) => payLineVisible(line.sites, pick));
  const sections = ["Shifts", "Trips", "Reimbursements"] as const;
  const total = sumMoney(shown.map((line) => line.amount));
  return (
    <Screen>
      <p className="text-sm font-semibold text-[var(--accent)]">Admin</p>
      <Title sub="Nov 9 to Nov 15. Shifts stay hourly. Trips are a flat rate. Reimbursements are listed on their own.">Weekly pay review</Title>
      <p className="mb-4 font-semibold text-[var(--accent)]">Pay rates</p>
      <SiteChecks
        legend="Show pay for"
        sites={previewPaySites}
        pick={pick.all ? sitePickAll(previewPaySites.map((site) => site.id)) : pick}
        onChange={setPick}
      />
      {pick.all ? null : <p className="mb-4 text-sm text-stone-600">{PAY_SITE_FILTER_NOTE}</p>}
      <Card>
        <p className="text-lg font-semibold">Kajsa</p>
        {sections.map((section) => {
          const rows = shown.filter((line) => line.section === section);
          const sectionTotal = sumMoney(rows.map((line) => line.amount));
          return (
            <div key={section}>
              <h3 className={`font-semibold ${section === "Shifts" ? "mt-3" : "mt-4"}`}>{section}</h3>
              {rows.length === 0 ? <p className="mt-2 text-sm text-stone-600">No {section.toLowerCase()}</p> : null}
              {rows.map((line) => (
                <div key={line.key}>
                  <p className="mt-3 font-medium">{line.title}</p>
                  <p className="text-sm text-stone-600">{line.detail}</p>
                  {section === "Shifts" ? (
                    <div className="mt-2 grid grid-cols-2 gap-2">
                      <Button disabled={!pick.all}>Pay</Button>
                      <Button tone="quiet" disabled={!pick.all}>Not yet paid</Button>
                    </div>
                  ) : null}
                </div>
              ))}
              <p className="mt-2 font-semibold">{section} {money(sectionTotal)}</p>
            </div>
          );
        })}
        <p className="mt-3 text-lg font-semibold">To pay {money(total)}</p>
        {pick.all ? <p className="text-sm text-stone-600">Includes $12.50 already paid on Charges. Marking this week paid will not pay that again.</p> : null}
        <Button className="mt-3 w-full" disabled={!pick.all}>Mark paid</Button>
        {pick.all ? null : <p className="mt-2 text-sm text-stone-600">Check All to mark this week paid.</p>}
      </Card>
      <PreviewTabs active="Pay" admin />
    </Screen>
  );
}

function ChargeLook() {
  return (
    <Screen>
      <div className="mb-4 grid grid-cols-2 gap-2">
        <span className="flex min-h-12 items-center justify-center rounded-2xl bg-white text-base font-semibold text-stone-800 ring-1 ring-stone-200">Shifts</span>
        <span className="flex min-h-12 items-center justify-center rounded-2xl bg-[var(--accent)] text-base font-semibold text-white">Reimbursements</span>
      </div>
      <Title sub="Log a purchase for reimbursement. No email is sent.">Labour & reimbursements</Title>
      <Card className="mb-4">
        <h2 className="font-semibold">Edit charge</h2>
        <Field label="Amount"><input className={inputClass} value="18.40" readOnly /></Field>
        <fieldset className="mb-4">
          <legend className="mb-1 text-sm font-medium text-stone-600">Kiosks</legend>
          <div className="grid gap-2">
            <label className="flex min-h-12 items-center gap-3 rounded-2xl bg-stone-50 px-3"><input type="checkbox" readOnly /> All</label>
            <label className="flex min-h-12 items-center gap-3 rounded-2xl bg-stone-50 px-3"><input type="checkbox" defaultChecked readOnly /> UofT</label>
            <label className="flex min-h-12 items-center gap-3 rounded-2xl bg-stone-50 px-3"><input type="checkbox" defaultChecked readOnly /> RBC</label>
          </div>
        </fieldset>
        <Field label="What for"><input className={inputClass} value="Oat milk" readOnly /></Field>
        <div className="mt-2 grid grid-cols-2 gap-2">
          <Button tone="quiet">Cancel</Button>
          <Button>Save changes</Button>
        </div>
      </Card>
      <Card>
        <h2 className="font-semibold">Add a charge</h2>
        <Field label="Amount"><input className={inputClass} placeholder="0.00" readOnly /></Field>
        <Field label="What for"><input className={inputClass} placeholder="e.g. milk" readOnly /></Field>
        <Button>Save charge</Button>
      </Card>
      <PreviewTabs active="Pay" />
    </Screen>
  );
}

const cupPacks = [
  { name: "sleeve", perBase: 50 },
  { name: "box", perBase: 1000 },
];
const oatPacks = [{ name: "box", perBase: 6 }];

function demoRows() {
  const oat = toWarehouseRow({ skuId: "oat", name: "Oat milk", baseUnit: "cartons", category: "Milk", onHand: 6, reorderBelow: 12, packs: oatPacks });
  const cups = toWarehouseRow({ skuId: "cups", name: "12 oz hot cups", baseUnit: "cups", category: "Cups", onHand: 0, reorderBelow: 1000, packs: cupPacks });
  const lids = toWarehouseRow({ skuId: "lids", name: "Lids", baseUnit: "lids", category: "Cups", onHand: 2000, reorderBelow: 1000, packs: [{ name: "box", perBase: 1000 }] });
  return [oat, cups, lids];
}

function StockTechLook() {
  return (
    <Screen>
      <Title sub="Dupont counts first. A kiosk line is low, out, or OK.">Stock</Title>
      <WarehouseListView rows={demoRows()} orders={[]} ordersOff={false} busyId="" onAction={async () => undefined} onReceive={async () => undefined} onCancel={async () => undefined} />
      <StockGlanceView
        locations={[
          { id: "sinai", name: "Sinai", status: "out" },
          { id: "uoft", name: "UofT", status: "low" },
        ]}
        lowCount={2}
      />
      <PreviewTabs active="Stock" />
    </Screen>
  );
}

function StockAdminLook() {
  const rows = demoRows().filter((row) => row.reorder);
  return (
    <Screen>
      <Title sub="Dupont counts first. A kiosk line is low, out, or OK.">Stock</Title>
      <ReorderBanner items={rows.map((row) => ({ id: row.skuId, name: row.name, amount: row.amount }))} />
      <WarehouseListView rows={demoRows()} orders={[{ id: "oat-order", skuId: "oat", qtyBase: 6 }]} ordersOff={false} busyId="" onAction={async () => undefined} onReceive={async () => undefined} onCancel={async () => undefined} />
      <StockGlanceView
        locations={[
          { id: "sinai", name: "Sinai", status: "out" },
          { id: "uoft", name: "UofT", status: "low" },
        ]}
        lowCount={2}
      />
      <PreviewTabs active="Stock" />
    </Screen>
  );
}

function DupontLook() {
  return (
    <Screen>
      <BackLink to="/inventory">Stock</BackLink>
      <Title sub="On hand is the count at Dupont. An order on the way does not change it.">Dupont</Title>
      <WarehouseListView rows={demoRows()} orders={[]} ordersOff={false} busyId="" onAction={async () => undefined} onReceive={async () => undefined} onCancel={async () => undefined} />
      <PreviewTabs active="Stock" />
    </Screen>
  );
}

function LowOutLook() {
  return (
    <Screen>
      <BackLink to="/inventory">Stock</BackLink>
      <Title sub="Every item flagged low or out. Status only.">Low or out</Title>
      <LowOutListView
        rows={[
          { id: "1", place: "Sinai", item: "Oat milk", status: "out" },
          { id: "2", place: "UofT", item: "12 oz hot cups", status: "low" },
        ]}
      />
      <PreviewTabs active="Stock" />
    </Screen>
  );
}

function FlagLook() {
  return (
    <Screen>
      <Title>Stock</Title>
      <Card>
        <h2 className="text-lg font-semibold">Flag an item</h2>
        <p className="mt-1 text-sm text-stone-600">Pick a location, pick an item, then mark it.</p>
        <Field label="Location">
          <select className={inputClass} defaultValue="sinai"><option>Sinai</option></select>
        </Field>
        <p className="mb-2 text-sm font-medium text-stone-600">Item</p>
        <p className="rounded-2xl bg-[var(--accent)] px-4 py-3 font-semibold text-white">Oat milk</p>
        <div className="mt-3 grid grid-cols-3 gap-2">
          <Button tone="quiet">Low</Button>
          <Button tone="quiet">Out</Button>
          <Button tone="quiet">Restocked</Button>
        </div>
      </Card>
      <PreviewTabs active="Stock" />
    </Screen>
  );
}

function PayNowLook() {
  return (
    <Screen>
      <PayPeriodDetailView
        heading="This period"
        detail={{
          from: "2026-11-16",
          to: "2026-11-22",
          shifts: [{ date: "2026-11-16", site: "Sinai", minutes: 65, amount: 23.83 }],
          trips: [{ date: "2026-11-18", kind: "milk_run", sites: ["Sinai", "UofT"], note: "", amount: 10, milkCost: 6.4, receiptReceived: false }],
          reimbursements: [
            { date: "2026-11-16", note: "Oat milk", amount: 18.4 },
            { date: "2026-11-18", note: "Milk run", amount: 6.4, held: true },
          ],
          shiftsTotal: 23.83,
          tripsTotal: 10,
          reimbursementsTotal: 18.4,
          alreadyPaidTotal: 0,
          total: 52.23,
          toPay: 52.23,
        }}
        past={[{ from: "2026-11-09", to: "2026-11-15" }]}
        onPast={() => undefined}
      />
      <PreviewTabs active="Pay" />
    </Screen>
  );
}

function PayPastLook() {
  return (
    <Screen>
      <PayPeriodDetailView
        heading="Past period"
        detail={{
          from: "2026-11-09",
          to: "2026-11-15",
          shifts: [
            { date: "2026-11-09", site: "UofT", minutes: 65, amount: 23.83 },
            { date: "2026-11-11", site: "Sinai", minutes: 80, amount: 29.33 },
          ],
          trips: [{ date: "2026-11-11", kind: "warehouse_pickup", sites: [], note: "", amount: 12 }],
          reimbursements: [{ date: "2026-11-10", note: "Cups", amount: 12.5 }],
          shiftsTotal: 53.16,
          tripsTotal: 12,
          reimbursementsTotal: 12.5,
          alreadyPaidTotal: 0,
          total: 77.66,
          toPay: 77.66,
        }}
        past={[]}
        onCurrent={() => undefined}
      />
      <PreviewTabs active="Pay" />
    </Screen>
  );
}
