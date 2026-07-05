# Helios Dynamics Technical Whitepaper — Helios-9 Grid Storage Platform

## Abstract

The Helios-9 is Helios Dynamics' ninth-generation containerized battery energy storage system
(BESS), engineered for utility-scale solar-shifting and standalone grid services. This paper
describes the cell chemistry, thermal architecture, degradation characteristics, and measured
field performance across the first 41 deployed sites.

## Cell Chemistry and Architecture

The Helios-9 cell uses a lithium iron phosphate (LFP) chemistry with a proprietary carbon-doped
cathode coating that raises usable energy density to 182 Wh/kg at the cell level — roughly 9%
above the LFP fleet average — while preserving the thermal stability that makes LFP the default
choice for stationary storage. Each 20-foot enclosure houses 5.2 MWh of nameplate capacity
arranged in 12 liquid-cooled racks, with rack-level DC-DC converters that isolate weak strings
and eliminate whole-container derating from single-rack faults.

The platform supports both 4-hour and 8-hour discharge duration configurations from the same
enclosure design; the 8-hour variant pairs two enclosures per power conversion block and
dispatches them sequentially to halve per-enclosure C-rate and extend cycle life.

## Measured Performance

Across the deployed fleet, the Helios-9 achieves a round-trip efficiency of 94.2% measured at
the AC point of interconnection, including auxiliary loads for thermal management averaged over
a full seasonal cycle. This compares favorably with the 89–92% range typical of competing LFP
containers, and is attributable primarily to the rack-level power electronics and a wider
allowable cell temperature band that reduces HVAC duty cycles.

## Degradation and Warranty

Fleet telemetry across 2.1 million equivalent full cycles shows capacity fade of 1.8% per 1,000
cycles at a 0.5C average duty profile and 25°C mean cell temperature — a fade rate that supports
a 20-year service life at daily cycling with one augmentation event in year 12. Helios Dynamics
warrants 70% retained capacity at 8,000 cycles or 20 years, whichever comes first.

Calendar aging contributes approximately 0.9% capacity loss per year at 50% average state of
charge. The battery management system actively schedules state-of-charge windows around
forecasted dispatch to minimize combined cycling and calendar fade, which field data indicates
extends effective life by 14% versus naive full-range cycling.

## System Specifications

| Parameter | 4-hour configuration | 8-hour configuration |
| --- | --- | --- |
| Nameplate energy | 5.2 MWh per enclosure | 10.4 MWh per block |
| Power rating | 1.3 MW | 1.3 MW |
| Round-trip efficiency (AC) | 94.2% | 93.6% |
| Capacity fade | 1.8% per 1,000 cycles | 1.5% per 1,000 cycles |
| Footprint | 14.9 m² | 29.8 m² |
| Cycle warranty | 8,000 cycles | 10,000 cycles |

## Safety Systems

Each enclosure integrates three independent protection layers: cell-level fusing with
per-cell voltage and temperature telemetry sampled at 1 Hz; rack-level off-gas detection using
dual-wavelength NDIR sensors that trigger isolation 40–90 seconds before thermal runaway
propagation in UL 9540A testing; and container-level clean-agent suppression with exterior
deluge connections for fire-service overhaul. The Helios-9 completed UL 9540A unit-level testing
with no flame propagation beyond the initiating module.

## Grid Services and Dispatch

The platform's 250 ms full-power response time qualifies it for the fastest frequency-response
products in CAISO, ERCOT, and PJM. A co-optimizing dispatch engine bids energy arbitrage,
ancillary services, and capacity simultaneously, and field results show a 22% revenue uplift
versus energy-only dispatch across the 2025 fleet. Integration with solar plant controllers
enables clipped-energy recapture, which added 3.1% to annual throughput at co-located sites
without additional interconnection capacity.

## Deployment Economics

At 2025 pricing, the installed cost of the 4-hour configuration averages $214/kWh including
power conversion, transformers, and commissioning. Levelized cost of storage across a 20-year
life with one augmentation lands at $87/MWh-cycled for daily-cycled solar-shifting duty. The
8-hour configuration trades higher upfront cost for lower fade and roughly 12% lower levelized
cost in markets that compensate long-duration capacity.
