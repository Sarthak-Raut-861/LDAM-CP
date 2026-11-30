import { NextResponse } from 'next/server';

const RTDB_URL = process.env.NEXT_PUBLIC_FIREBASE_DATABASE_URL || 'https://ldam-cp-default-rtdb.firebaseio.com';

// Active LED state for physical ESP32 controller
let currentActiveLed: number | null = null;
let currentActiveLeds: number[] = [];
let lastActivatedAt: string | null = null;

function parseLedValues(val: unknown): number[] {
  if (val === null || val === undefined || val === '' || val === 0 || val === '0' || val === 'null') {
    return [];
  }
  if (typeof val === 'number') {
    return val > 0 ? [val] : [];
  }
  if (Array.isArray(val)) {
    return val.map(Number).filter((n) => !isNaN(n) && n > 0);
  }
  if (typeof val === 'object') {
    return Object.values(val as Record<string, unknown>)
      .map(Number)
      .filter((n) => !isNaN(n) && n > 0);
  }
  if (typeof val === 'string') {
    return val
      .split(',')
      .map((s) => Number(s.trim()))
      .filter((n) => !isNaN(n) && n > 0);
  }
  return [];
}

export async function GET() {
  // Attempt to read latest state from Firebase RTDB if available
  try {
    const res = await fetch(`${RTDB_URL}/deviceSyncStatus/activeLed.json`, {
      cache: 'no-store',
    });
    if (res.ok) {
      const val = await res.json();
      currentActiveLeds = parseLedValues(val);
      currentActiveLed = currentActiveLeds.length > 0 ? currentActiveLeds[currentActiveLeds.length - 1] : null;
    }
  } catch {
    // Fall back to memory
  }

  return NextResponse.json({
    activeLed: currentActiveLed,
    activeLeds: currentActiveLeds,
    lastActivatedAt,
    shiftRegister: currentActiveLed ? Math.floor((currentActiveLed - 1) / 8) + 1 : null,
    bitIndex: currentActiveLed ? (currentActiveLed - 1) % 8 : null,
  }, {
    headers: {
      'Cache-Control': 'no-store, max-age=0',
      'Access-Control-Allow-Origin': '*',
    }
  });
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { ledId, activeLeds, skipFirebaseWrite } = body;

    let payloadToFirebase: number | number[] | null = null;

    if (Array.isArray(activeLeds)) {
      const normalized = activeLeds.map(Number).filter((n) => !isNaN(n) && n > 0);
      currentActiveLeds = normalized;
      currentActiveLed = normalized.length > 0 ? normalized[normalized.length - 1] : null;
      payloadToFirebase = normalized.length === 0 ? null : normalized.length === 1 ? normalized[0] : normalized;
      lastActivatedAt = normalized.length > 0 ? new Date().toISOString() : null;
    } else if (ledId === null || ledId === 0 || ledId === undefined) {
      currentActiveLed = null;
      currentActiveLeds = [];
      payloadToFirebase = null;
      lastActivatedAt = null;
    } else {
      const id = Number(ledId);
      // Valid IDs: 1-28 (individual slots), 30-36 (entire days: 30=Mon ... 36=Sun), 99 (7-day sequence)
      if ((id >= 1 && id <= 28) || (id >= 30 && id <= 36) || id === 99) {
        currentActiveLed = id;
        currentActiveLeds = [id];
        payloadToFirebase = id;
        lastActivatedAt = new Date().toISOString();
      } else {
        currentActiveLed = null;
        currentActiveLeds = [];
        payloadToFirebase = null;
      }
    }

    // Sync to Firebase Realtime Database via single atomic PATCH (unless client WebSocket already wrote it)
    if (!skipFirebaseWrite) {
      try {
        await fetch(`${RTDB_URL}/deviceSyncStatus.json`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            activeLed: payloadToFirebase,
            activeLeds: currentActiveLeds,
            lastSeen: new Date().toISOString(),
          }),
        });
      } catch (firebaseErr) {
        console.error('[API] Error pushing active-led to Firebase:', firebaseErr);
      }
    }

    return NextResponse.json({
      success: true,
      activeLed: currentActiveLed,
      activeLeds: currentActiveLeds,
      lastActivatedAt,
      shiftRegister: currentActiveLed ? Math.floor((currentActiveLed - 1) / 8) + 1 : null,
      bitIndex: currentActiveLed ? (currentActiveLed - 1) % 8 : null,
    });
  } catch {
    return NextResponse.json({ success: false, error: 'Invalid payload' }, { status: 400 });
  }
}

