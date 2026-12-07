package com.rewatt.app.ui.sensor

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.VolumeDown
import androidx.compose.material.icons.automirrored.rounded.VolumeUp
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.rewatt.app.security.SirenVolume
import kotlin.math.roundToInt

/**
 * Settings: how loud the fire and intruder sirens ring (10…100 %, 10 % steps). [onTest] plays the
 * siren briefly at the chosen level.
 */
@Composable
fun SirenVolumeSection(onTest: () -> Unit) {
    val percent by SirenVolume.percent.collectAsStateWithLifecycle()
    // Follows the finger while dragging; saved when the drag ends.
    var dragging by remember { mutableFloatStateOf(-1f) }
    val shown = if (dragging >= 0f) dragging.roundToInt() else percent

    Column {
        Text("Siren Volume", fontSize = 18.sp, fontWeight = FontWeight.Bold, color = Color(0xFF09090B))
        Text("How loud the fire and intruder sirens ring.", fontSize = 13.sp, color = Color(0xFF6B7280))
    }
    Card(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(20.dp),
        colors = CardDefaults.cardColors(containerColor = Color(0xFFECEEEF)),
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text("VOLUME", fontSize = 11.sp, fontWeight = FontWeight.Bold, color = Color(0xFF374151), modifier = Modifier.weight(1f))
                Text("$shown%", fontSize = 22.sp, fontWeight = FontWeight.Bold, color = Color(0xFF09090B))
            }
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.AutoMirrored.Rounded.VolumeDown, contentDescription = null, tint = Color(0xFF6B7280), modifier = Modifier.size(22.dp))
                Slider(
                    value = shown.toFloat(),
                    onValueChange = { dragging = it },
                    onValueChangeFinished = {
                        if (dragging >= 0f) SirenVolume.set(dragging.roundToInt())
                        dragging = -1f
                    },
                    valueRange = SirenVolume.MIN_PERCENT.toFloat()..SirenVolume.MAX_PERCENT.toFloat(),
                    steps = (SirenVolume.MAX_PERCENT - SirenVolume.MIN_PERCENT) / SirenVolume.STEP_PERCENT - 1,
                    colors = SliderDefaults.colors(thumbColor = Color(0xFF09090B), activeTrackColor = Color(0xFF09090B)),
                    modifier = Modifier.weight(1f).padding(horizontal = 6.dp),
                )
                Icon(Icons.AutoMirrored.Rounded.VolumeUp, contentDescription = null, tint = Color(0xFF6B7280), modifier = Modifier.size(22.dp))
            }
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    "Applies to both sirens and the spoken warning.",
                    fontSize = 13.sp,
                    color = Color(0xFF4B5563),
                    modifier = Modifier.weight(1f),
                )
                Spacer(Modifier.width(8.dp))
                OutlinedButton(
                    onClick = onTest,
                    shape = RoundedCornerShape(14.dp),
                    colors = ButtonDefaults.outlinedButtonColors(contentColor = Color(0xFF09090B)),
                ) {
                    Text("Test 2 s", fontWeight = FontWeight.Bold)
                }
            }
        }
    }
}
