const test = require('node:test');
const assert = require('node:assert/strict');

const TaxRules = require('../tax-rules.js');

const DEFAULT_RATES = {
    eeBHXH: 8,
    eeBHYT: 1.5,
    eeBHTN: 1,
    erBHXH: 17.5,
    erBHYT: 3,
    erBHTN: 1
};

function makeParams(periodKey, dependents = 0, region = 1) {
    return TaxRules.buildParams(periodKey, {
        region,
        dependents,
        insuranceType: 'actual',
        customInsuranceSalary: 0,
        rates: DEFAULT_RATES
    });
}

test('calculatePIT law109-2025 (5 brackets)', () => {
    const brackets = TaxRules.PIT_SCHEDULES['law109-2025'];
    assert.equal(brackets.length, 5);

    const cases = [
        [0, 0],
        [10000000, 500000],
        [10000100, 500010],
        [30000000, 2500000],
        [60000000, 8500000],
        [100000000, 20500000],
        [120000000, 27500000]
    ];

    for (const [taxable, expected] of cases) {
        const res = TaxRules.calculatePIT(taxable, brackets);
        assert.equal(res.steps.length, 5);
        assert.equal(Math.round(res.pit), expected, `taxable=${taxable}`);
        if (taxable === 10000100) {
            assert.equal(res.steps[1].active, true);
            assert.equal(res.steps[0].taxable, 10000000);
        }
    }
});

test('calculatePIT tt111-2013 (7 brackets)', () => {
    const brackets = TaxRules.PIT_SCHEDULES['tt111-2013'];
    assert.equal(brackets.length, 7);

    const cases = [
        [5000000, 250000],
        [5000100, 250010],
        [10000000, 750000],
        [18000000, 1950000],
        [32000000, 4750000],
        [52000000, 9750000],
        [80000000, 18150000],
        [100000000, 25150000]
    ];

    for (const [taxable, expected] of cases) {
        const res = TaxRules.calculatePIT(taxable, brackets);
        assert.equal(res.steps.length, 7);
        assert.equal(Math.round(res.pit), expected, `taxable=${taxable}`);
        if (taxable === 5000100) {
            assert.equal(res.steps[1].active, true);
            assert.equal(res.steps[0].taxable, 5000000);
        }
    }
});

test('Gross->Net july-2026 with 30,000,000 gross and 0/1/2 dependents', () => {
    const r0 = TaxRules.calculateGrossToNet(30000000, makeParams('july-2026', 0));
    assert.equal(r0.totalInsuranceEE, 3150000);
    assert.equal(r0.taxableIncome, 11350000);
    assert.equal(r0.pit, 635000);
    assert.equal(r0.net, 26215000);

    const r1 = TaxRules.calculateGrossToNet(30000000, makeParams('july-2026', 1));
    assert.equal(r1.taxableIncome, 5150000);
    assert.equal(r1.pit, 257500);
    assert.equal(r1.net, 26592500);

    const r2 = TaxRules.calculateGrossToNet(30000000, makeParams('july-2026', 2));
    assert.equal(r2.taxableIncome, 0);
    assert.equal(r2.pit, 0);
    assert.equal(r2.net, 26850000);
});

test('Gross->Net jan-2026 (2026 PIT) and prev-2026 (old PIT) with 30,000,000 gross', () => {
    const jan0 = TaxRules.calculateGrossToNet(30000000, makeParams('jan-2026', 0));
    assert.equal(jan0.pit, 635000);
    assert.equal(jan0.net, 26215000);

    const jan1 = TaxRules.calculateGrossToNet(30000000, makeParams('jan-2026', 1));
    assert.equal(jan1.pit, 257500);
    assert.equal(jan1.net, 26592500);

    const jan2 = TaxRules.calculateGrossToNet(30000000, makeParams('jan-2026', 2));
    assert.equal(jan2.pit, 0);
    assert.equal(jan2.net, 26850000);

    const prev0 = TaxRules.calculateGrossToNet(30000000, makeParams('prev-2026', 0));
    assert.equal(prev0.pit, 1627500);
    assert.equal(prev0.net, 25222500);

    const prev1 = TaxRules.calculateGrossToNet(30000000, makeParams('prev-2026', 1));
    assert.equal(prev1.taxableIncome, 11450000);
    assert.equal(prev1.pit, 967500);
    assert.equal(prev1.net, 25882500);
});

test('REGULATIONS deduction values and pitSchedule mapping per period', () => {
    for (const key of ['jan-2027', 'july-2026', 'jan-2026']) {
        assert.equal(TaxRules.REGULATIONS[key].selfDeduction, 15500000);
        assert.equal(TaxRules.REGULATIONS[key].dependentDeduction, 6200000);
        assert.equal(TaxRules.REGULATIONS[key].pitSchedule, 'law109-2025');
    }

    assert.equal(TaxRules.REGULATIONS['prev-2026'].selfDeduction, 11000000);
    assert.equal(TaxRules.REGULATIONS['prev-2026'].dependentDeduction, 4400000);
    assert.equal(TaxRules.REGULATIONS['prev-2026'].pitSchedule, 'tt111-2013');
});

test('Insurance cap july-2026 at 80,000,000 gross', () => {
    const res = TaxRules.calculateGrossToNet(80000000, makeParams('july-2026', 0));
    // BHXH/BHYT base capped at 20 * 2,530,000 = 50,600,000 -> eeBHXH = 4,048,000
    assert.equal(res.eeBHXH, 4048000);
});

test('Insurance caps differ by period at 120,000,000 gross', () => {
    const julyRes = TaxRules.calculateGrossToNet(120000000, makeParams('july-2026', 0, 1));
    assert.equal(julyRes.eeBHXH, 4048000);
    assert.equal(julyRes.eeBHTN, 1062000);

    const janRes = TaxRules.calculateGrossToNet(120000000, makeParams('jan-2026', 0, 1));
    assert.equal(janRes.eeBHXH, 3744000);
    assert.equal(janRes.eeBHTN, 1062000);
    assert.equal(janRes.totalInsuranceEE, 5508000);
    assert.equal(janRes.taxableIncome, 98992000);
    assert.equal(janRes.pit, 20197600);
    assert.equal(janRes.net, 94294400);

    const prevRes = TaxRules.calculateGrossToNet(120000000, makeParams('prev-2026', 0, 1));
    assert.equal(prevRes.eeBHXH, 3744000);
    assert.equal(prevRes.eeBHTN, 992000);
});

test('Net->Gross round trip for all regulation periods', () => {
    const nets = [5000000, 15000000, 25000000, 26215000, 60000000, 120000000];

    for (const period of ['jan-2027', 'july-2026', 'jan-2026', 'prev-2026']) {
        for (const deps of [0, 1, 2]) {
            const params = makeParams(period, deps);
            for (const net of nets) {
                const r = TaxRules.calculateNetToGross(net, params);
                const verify = TaxRules.calculateGrossToNet(r.gross, params);
                assert.ok(
                    Math.abs(verify.net - net) <= 1,
                    `Round trip failed for period=${period}, deps=${deps}, net=${net}, got=${verify.net}`
                );
                assert.ok(
                    r.gross >= net,
                    `Expected gross >= net for period=${period}, deps=${deps}, net=${net}, gross=${r.gross}`
                );
            }
        }
    }

    const july30m = TaxRules.calculateNetToGross(26215000, makeParams('july-2026', 0));
    assert.ok(
        Math.abs(Math.round(july30m.gross) - 30000000) <= 1,
        `Expected july-2026 gross within 1 of 30000000, got ${july30m.gross}`
    );

    const jan30m = TaxRules.calculateNetToGross(26215000, makeParams('jan-2026', 0));
    assert.ok(
        Math.abs(Math.round(jan30m.gross) - 30000000) <= 1,
        `Expected jan-2026 gross within 1 of 30000000, got ${jan30m.gross}`
    );

    const prev30m = TaxRules.calculateNetToGross(25222500, makeParams('prev-2026', 0));
    assert.ok(
        Math.abs(Math.round(prev30m.gross) - 30000000) <= 1,
        `Expected prev-2026 gross within 1 of 30000000, got ${prev30m.gross}`
    );
});

test('buildParams throws on unknown period', () => {
    assert.throws(() => {
        makeParams('unknown-period', 0);
    });
});


test('January 2027 regional wage and employee/employer BHTN caps (Decree 399/2026)', () => {
    const regions = [
        [1, 5700000, 114000000, 106200000],
        [2, 5080000, 101600000, 94600000],
        [3, 4450000, 89000000, 82800000],
        [4, 4040000, 80800000, 74000000]
    ];

    for (const [region, wage, cap, previousCap] of regions) {
        const params = makeParams('jan-2027', 0, region);
        assert.equal(params.regionMinWage, wage);
        for (const gross of [cap - 1000000, cap, cap + 1000000, 120000000]) {
            const result = TaxRules.calculateGrossToNet(gross, params);
            assert.equal(result.eeBHTN, Math.min(gross, cap) * 0.01);
            assert.equal(result.erBHTN, Math.min(gross, cap) * 0.01);
            assert.equal(result.eeBHXH, 4048000);
            assert.equal(result.eeBHYT, 759000);
            assert.equal(result.erBHXH, 8855000);
            assert.equal(result.erBHYT, 1518000);
            const inverse = TaxRules.calculateNetToGross(result.net, params);
            assert.ok(Math.abs(inverse.gross - gross) <= 1, `region=${region}, gross=${gross}`);
        }
        const historical = TaxRules.calculateGrossToNet(120000000, makeParams('july-2026', 0, region));
        assert.equal(historical.eeBHTN, previousCap * 0.01);
        assert.equal(historical.erBHTN, previousCap * 0.01);
        const before = TaxRules.calculateGrossToNet(70000000, makeParams('july-2026', 0, region));
        const after = TaxRules.calculateGrossToNet(70000000, params);
        assert.equal(after.eeBHTN, 700000);
        assert.equal(after.net, before.net);
    }
});

test('Default period changes at midnight in Vietnam on January 1, 2027', () => {
    assert.equal(TaxRules.getDefaultPeriod(new Date('2026-12-31T16:59:59.999Z')), 'july-2026');
    assert.equal(TaxRules.getDefaultPeriod(new Date('2026-12-31T17:00:00.000Z')), 'jan-2027');
    assert.equal(TaxRules.getDefaultPeriod(new Date('2027-01-01T12:00:00+07:00')), 'jan-2027');
});
