package com.rewatt.app.telemetry

import org.json.JSONException
import org.json.JSONObject

object UsbDataParser {
    fun parseTelemetry(
        line: String,
        capturedAtMillis: Long = System.currentTimeMillis(),
    ): RadarTelemetry? {
        return try {
            val root = JSONObject(line.trim())
            val radar = root.getJSONObject("radar")

            val state = radar.getInt("state")
            val movD  = radar.optInt("mov_d", 0)
            val movE  = radar.optInt("mov_e", 0)
            val statD = radar.optInt("stat_d", 0)
            val statE = radar.optInt("stat_e", 0)

            val distanceCm = when (state) {
                1, 3 -> movD
                2    -> statD
                else -> 0
            }

            // The firmware sends 0.00 / 0.00 until the SHT3x gives its first reading (and keeps doing so
            // if the sensor never answers), so both exactly 0 means "no reading", not a freezing dry room.
            val rawTemp = root.optDouble("temp", Double.NaN).takeIf { !it.isNaN() }
            val rawHum  = root.optDouble("hum",  Double.NaN).takeIf { !it.isNaN() }
            val climateMissing = rawTemp == 0.0 && rawHum == 0.0
            // Outside the SHT3x's range = a line damaged on the USB link (digits glued together): no value.
            val temp = rawTemp?.takeUnless { climateMissing }?.takeIf { it in TEMP_RANGE_C }?.toFloat()
            val hum  = rawHum?.takeUnless { climateMissing }?.takeIf { it in HUMIDITY_RANGE }?.toFloat()

            RadarTelemetry(
                presence              = state > 0,
                movingEnergy          = movE,
                stationaryEnergy      = statE,
                distanceCm            = distanceCm,
                temperatureC          = temp,
                humidityPercent       = hum,
                capturedAtMillis      = capturedAtMillis,
                rawPacket             = line.trim(),
                radarState            = state,
                movingDistanceCm      = movD,
                stationaryDistanceCm  = statD,
            )
        } catch (_: JSONException) {
            null
        }
    }

    private val plainGasPattern = Regex("""VOC:(-?\d+),NOX:(-?\d+)""")

    /**
     * Optional SGP41 gas reading. Primary format: `"voc"` / `"nox"` fields in the module's JSON line;
     * fallback: plain-text `VOC:102,NOX:1` lines (last match wins, so glued chunks still parse).
     * Returns null when the line carries no gas data — i.e. modules without an SGP41 are unaffected —
     * and when a value is above 500, which the sensor can't produce: the line was damaged on the USB
     * link (characters dropped, e.g. `"nox":1,"sraw_voc":30671` arriving as `"nox":130671`). Such a line
     * is ignored as a whole, so it can never count towards the fire alarm.
     */
    fun parseGas(
        line: String,
        capturedAtMillis: Long = System.currentTimeMillis(),
    ): GasReading? {
        val trimmed = line.trim()
        val voc: Int
        val nox: Int
        if (trimmed.startsWith("{")) {
            val root = runCatching { JSONObject(trimmed) }.getOrNull() ?: return null
            if (!root.has("voc") && !root.has("nox")) return null
            voc = root.optInt("voc", -1)
            nox = root.optInt("nox", -1)
        } else {
            val match = plainGasPattern.findAll(trimmed).lastOrNull() ?: return null
            voc = match.groupValues[1].toIntOrNull() ?: -1
            nox = match.groupValues[2].toIntOrNull() ?: -1
        }
        if (voc > MAX_GAS_INDEX || nox > MAX_GAS_INDEX) return null
        return GasReading(
            vocIndex = voc.toValidIndex(),
            noxIndex = nox.toValidIndex(),
            capturedAtMillis = capturedAtMillis,
        )
    }

    /** Negative (the firmware sends -1 on a failed read) means "no value". */
    private fun Int.toValidIndex(): Int? = takeIf { it >= 0 }

    /** The SGP41 Gas Index Algorithm outputs 0..500 for both VOC and NOx. */
    private const val MAX_GAS_INDEX = 500

    /** SHT3x measuring range. */
    private val TEMP_RANGE_C = -40.0..125.0
    private val HUMIDITY_RANGE = 0.0..100.0
}
