package com.rewatt.app.security

import android.content.Context
import android.content.SharedPreferences
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * Settings → Siren volume: how loud the fire and intruder sirens ring, as a share of the phone's
 * alarm volume range (10…100 %, 10 % steps). Default 100 %. Kept between app launches.
 */
object SirenVolume {
    const val MIN_PERCENT = 10
    const val MAX_PERCENT = 100
    const val STEP_PERCENT = 10

    private const val PREFS = "rewatt_display_prefs"
    private const val KEY_PERCENT = "siren_volume_percent"

    private var prefs: SharedPreferences? = null
    private val level = MutableStateFlow(MAX_PERCENT)
    val percent: StateFlow<Int> = level.asStateFlow()

    fun init(context: Context) {
        val p = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        prefs = p
        level.value = clamp(p.getInt(KEY_PERCENT, MAX_PERCENT))
    }

    fun set(percent: Int) {
        val value = clamp(percent)
        level.value = value
        prefs?.edit()?.putInt(KEY_PERCENT, value)?.apply()
    }

    /** The alarm-stream index for [percent] of [maxIndex]; never 0, so the siren is always heard. */
    fun streamIndex(maxIndex: Int, percent: Int = level.value): Int =
        ((maxIndex * clamp(percent) + 99) / 100).coerceIn(1, maxIndex.coerceAtLeast(1))

    private fun clamp(value: Int): Int = value.coerceIn(MIN_PERCENT, MAX_PERCENT)
}
