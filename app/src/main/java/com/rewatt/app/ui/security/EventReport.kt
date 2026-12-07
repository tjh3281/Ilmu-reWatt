package com.rewatt.app.ui.security

import android.graphics.Bitmap
import android.media.MediaMetadataRetriever
import android.text.format.Formatter
import android.widget.MediaController
import android.widget.VideoView
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.Shield
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.rewatt.app.R
import com.rewatt.app.security.EventResult
import com.rewatt.app.security.SecurityEvent
import java.io.File
import java.text.DateFormat
import java.util.Date
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

private val Page = Color(0xFFF4F5F7)
private val Ink = Color(0xFF09090B)
private val Muted = Color(0xFF6B7280)
private val Line = Color(0xFFE5E7EB)
private val Danger = Color(0xFFB91C1C)
private val Ok = Color(0xFF15803D)

/** Debug builds only: set by the `open_report` test intent to open the newest event's report. */
internal object DebugOpenReport {
    @Volatile var pending: Boolean = false
}

/** One piece of evidence in the report: a recorded clip or a captured photo. */
private data class Evidence(val file: File, val isClip: Boolean, val number: Int)

/**
 * A security event as a full-screen incident report. Landscape: the evidence viewer (video or photo,
 * shown whole) with a strip of every clip and photo under it on the left, the summary on the right.
 * Portrait: the same, stacked. Delete asks first.
 */
@Composable
internal fun EventReportDialog(
    event: SecurityEvent,
    clips: List<File>,
    photos: List<File>,
    onDelete: () -> Unit,
    onClose: () -> Unit,
) {
    val evidence = remember(clips, photos) {
        clips.mapIndexed { i, f -> Evidence(f, isClip = true, number = i + 1) } +
            photos.mapIndexed { i, f -> Evidence(f, isClip = false, number = i + 1) }
    }
    var selected by remember { mutableIntStateOf(0) }
    var confirmDelete by remember { mutableStateOf(false) }
    val current = evidence.getOrNull(selected.coerceIn(0, (evidence.size - 1).coerceAtLeast(0)))

    Dialog(
        onDismissRequest = onClose,
        properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false),
    ) {
        BoxWithConstraints(
            Modifier
                .fillMaxSize()
                .background(Page)
                .systemBarsPadding(),
        ) {
            val landscape = maxWidth > maxHeight
            val viewer: @Composable (Modifier) -> Unit = { modifier -> EvidenceViewer(current, modifier) }
            val strip: @Composable () -> Unit = {
                if (evidence.size > 1) EvidenceStrip(evidence, selected, onSelect = { selected = it })
            }
            val summary: @Composable (Modifier) -> Unit = { modifier ->
                ReportSummary(event, onDelete = { confirmDelete = true }, modifier)
            }

            Column(Modifier.fillMaxSize().padding(horizontal = 18.dp, vertical = 12.dp)) {
                ReportHeader(event, onClose)
                Spacer(Modifier.height(10.dp))
                if (landscape) {
                    Row(Modifier.fillMaxSize(), horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                        Column(Modifier.weight(1.6f).fillMaxHeight(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            viewer(Modifier.fillMaxWidth().weight(1f))
                            strip()
                        }
                        summary(Modifier.weight(1f).fillMaxHeight().verticalScroll(rememberScrollState()))
                    }
                } else {
                    Column(
                        Modifier.fillMaxSize().verticalScroll(rememberScrollState()),
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        viewer(Modifier.fillMaxWidth().aspectRatio(3f / 4f))
                        strip()
                        summary(Modifier.fillMaxWidth())
                    }
                }
            }
        }
    }

    if (confirmDelete) {
        AlertDialog(
            onDismissRequest = { confirmDelete = false },
            title = { Text(stringResource(R.string.sec_report_delete_title), fontWeight = FontWeight.Bold) },
            text = { Text(stringResource(R.string.sec_report_delete_body)) },
            confirmButton = {
                TextButton(onClick = {
                    confirmDelete = false
                    onDelete()
                }) { Text(stringResource(R.string.sec_delete), color = Danger, fontWeight = FontWeight.Bold) }
            },
            dismissButton = {
                TextButton(onClick = { confirmDelete = false }) { Text(stringResource(R.string.sec_report_cancel), color = Ink) }
            },
        )
    }
}

/** Title bar: report label, number and time, the result badge, close. */
@Composable
private fun ReportHeader(event: SecurityEvent, onClose: () -> Unit) {
    val stranger = event.result == EventResult.STRANGER
    val accent = if (stranger) Danger else Muted
    Row(verticalAlignment = Alignment.CenterVertically) {
        Box(
            Modifier.size(40.dp).clip(CircleShape).background(accent.copy(alpha = 0.12f)),
            contentAlignment = Alignment.Center,
        ) {
            Icon(Icons.Outlined.Shield, contentDescription = null, tint = accent, modifier = Modifier.size(22.dp))
        }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(
                stringResource(R.string.sec_report_title),
                fontSize = 11.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = 2.sp,
                color = Muted,
            )
            Text(
                stringResource(R.string.sec_report_id, reportNumber(event)) + "  ·  " +
                    DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.MEDIUM).format(Date(event.startedAtMillis)),
                fontSize = 17.sp,
                fontWeight = FontWeight.Bold,
                color = Ink,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        Spacer(Modifier.width(10.dp))
        Box(
            Modifier
                .clip(RoundedCornerShape(50))
                .background(if (stranger) Color(0xFFFEE2E2) else Color(0xFFF3F4F6))
                .padding(horizontal = 14.dp, vertical = 6.dp),
        ) {
            Text(resultLabel(event.result), fontSize = 13.sp, fontWeight = FontWeight.ExtraBold, color = accent, letterSpacing = 1.sp)
        }
        Spacer(Modifier.width(4.dp))
        IconButton(onClick = onClose) {
            Icon(Icons.Outlined.Close, contentDescription = stringResource(R.string.sec_close), tint = Ink)
        }
    }
    Spacer(Modifier.height(10.dp))
    HorizontalDivider(color = Line)
}

/** The selected clip (playing, with controls) or photo, shown whole on black. */
@Composable
private fun EvidenceViewer(item: Evidence?, modifier: Modifier) {
    Box(
        modifier.clip(RoundedCornerShape(18.dp)).background(Color.Black),
        contentAlignment = Alignment.Center,
    ) {
        when {
            item == null -> Text(
                stringResource(R.string.sec_report_no_evidence),
                color = Color.White.copy(alpha = 0.7f),
                fontSize = 14.sp,
                modifier = Modifier.padding(24.dp),
            )
            item.isClip -> {
                val path = item.file.absolutePath
                AndroidView(
                    // VideoView keeps the clip's own shape inside the space and centres it.
                    factory = { ctx ->
                        VideoView(ctx).apply {
                            setMediaController(MediaController(ctx).also { it.setAnchorView(this) })
                            setOnPreparedListener { player -> player.isLooping = true }
                        }
                    },
                    update = { view ->
                        if (view.tag != path) {
                            view.tag = path
                            view.setVideoPath(path)
                            view.start()
                        }
                    },
                    onRelease = { it.stopPlayback() },
                )
            }
            else -> FileImage(
                path = item.file.absolutePath,
                maxSide = 1600,
                modifier = Modifier.fillMaxSize(),
                contentScale = ContentScale.Fit,
            )
        }
        if (item != null) {
            Text(
                evidenceLabel(item).uppercase(),
                color = Color.White,
                fontSize = 11.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = 1.5.sp,
                modifier = Modifier
                    .align(Alignment.TopStart)
                    .padding(12.dp)
                    .clip(RoundedCornerShape(50))
                    .background(Color.Black.copy(alpha = 0.55f))
                    .padding(horizontal = 10.dp, vertical = 4.dp),
            )
        }
    }
}

/** Every clip and photo as a thumbnail; the selected one is outlined. */
@Composable
private fun EvidenceStrip(evidence: List<Evidence>, selected: Int, onSelect: (Int) -> Unit) {
    Row(
        Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        evidence.forEachIndexed { i, item ->
            val isSelected = i == selected
            Box(
                Modifier
                    .size(width = 96.dp, height = 64.dp)
                    .clip(RoundedCornerShape(12.dp))
                    .background(Color(0xFF1F2937))
                    .border(
                        width = if (isSelected) 3.dp else 1.dp,
                        color = if (isSelected) Ink else Line,
                        shape = RoundedCornerShape(12.dp),
                    )
                    .clickable { onSelect(i) },
                contentAlignment = Alignment.Center,
            ) {
                if (item.isClip) {
                    ClipThumbnail(item.file, Modifier.fillMaxSize())
                    Box(
                        Modifier.size(26.dp).clip(CircleShape).background(Color.Black.copy(alpha = 0.55f)),
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(Icons.Rounded.PlayArrow, contentDescription = null, tint = Color.White, modifier = Modifier.size(18.dp))
                    }
                } else {
                    FileImage(path = item.file.absolutePath, maxSide = 240, modifier = Modifier.fillMaxSize())
                }
                Text(
                    evidenceLabel(item),
                    color = Color.White,
                    fontSize = 10.sp,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier
                        .align(Alignment.BottomStart)
                        .padding(4.dp)
                        .clip(RoundedCornerShape(6.dp))
                        .background(Color.Black.copy(alpha = 0.55f))
                        .padding(horizontal = 5.dp, vertical = 1.dp),
                )
            }
        }
    }
}

/** The clip's first frame (blank until it is read). */
@Composable
private fun ClipThumbnail(file: File, modifier: Modifier) {
    val frame by produceState<Bitmap?>(null, file) {
        value = withContext(Dispatchers.IO) {
            runCatching {
                val retriever = MediaMetadataRetriever()
                try {
                    retriever.setDataSource(file.absolutePath)
                    retriever.getScaledFrameAtTime(0, MediaMetadataRetriever.OPTION_CLOSEST_SYNC, 240, 240)
                } finally {
                    retriever.release()
                }
            }.getOrNull()
        }
    }
    frame?.let { Image(it.asImageBitmap(), contentDescription = null, contentScale = ContentScale.Crop, modifier = modifier) }
}

/** Right-hand card: the event's facts, then Delete. */
@Composable
private fun ReportSummary(event: SecurityEvent, onDelete: () -> Unit, modifier: Modifier) {
    val context = LocalContext.current
    val time = DateFormat.getTimeInstance(DateFormat.MEDIUM)
    val yes = stringResource(R.string.sec_report_yes)
    val no = stringResource(R.string.sec_report_no)
    Column(modifier, verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Column(
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(18.dp))
                .background(Color.White)
                .border(1.dp, Line, RoundedCornerShape(18.dp))
                .padding(horizontal = 16.dp, vertical = 12.dp),
        ) {
            Text(stringResource(R.string.sec_report_summary), fontSize = 15.sp, fontWeight = FontWeight.Bold, color = Ink)
            Spacer(Modifier.height(6.dp))
            val stranger = event.result == EventResult.STRANGER
            FactRow(stringResource(R.string.sec_report_result), resultLabel(event.result), if (stranger) Danger else Ink)
            FactRow(stringResource(R.string.sec_report_started), time.format(Date(event.startedAtMillis)))
            FactRow(
                stringResource(R.string.sec_report_duration),
                event.endedAtMillis?.let { duration(it - event.startedAtMillis) } ?: stringResource(R.string.sec_report_in_progress),
            )
            event.bestScore?.takeIf { stranger }?.let {
                FactRow(stringResource(R.string.sec_report_match), "%.2f".format(it))
            }
            FactRow(
                stringResource(R.string.sec_report_torch),
                stringResource(if (event.torchUsed) R.string.sec_report_used else R.string.sec_report_not_used),
            )
            FactRow(
                stringResource(R.string.sec_report_alarm),
                event.alarmDismissedAtMillis?.let { time.format(Date(it)) } ?: stringResource(R.string.sec_report_not_dismissed),
            )
            FactRow(stringResource(R.string.sec_report_sent), if (event.mqttSent) yes else no, if (event.mqttSent) Ok else Muted)
            FactRow(
                stringResource(R.string.sec_report_evidence),
                stringResource(
                    R.string.sec_report_evidence_value,
                    event.clipCount,
                    event.photoCount,
                    Formatter.formatShortFileSize(context, event.sizeBytes),
                ),
                last = true,
            )
        }
        OutlinedButton(
            onClick = onDelete,
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(14.dp),
            colors = ButtonDefaults.outlinedButtonColors(contentColor = Danger),
        ) {
            Icon(Icons.Outlined.DeleteOutline, contentDescription = null, modifier = Modifier.size(18.dp))
            Spacer(Modifier.width(6.dp))
            Text(stringResource(R.string.sec_delete), fontWeight = FontWeight.Bold)
        }
    }
}

@Composable
private fun FactRow(label: String, value: String, valueColor: Color = Ink, last: Boolean = false) {
    Row(Modifier.fillMaxWidth().padding(vertical = 7.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(label, fontSize = 13.sp, color = Muted, modifier = Modifier.weight(1f))
        Spacer(Modifier.width(10.dp))
        Text(value, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = valueColor)
    }
    if (!last) HorizontalDivider(color = Line)
}

@Composable
private fun evidenceLabel(item: Evidence): String =
    if (item.isClip) stringResource(R.string.sec_clip_part, item.number) else stringResource(R.string.sec_report_photo, item.number)

/** Short, stable report number from the event id (e.g. "3F9A2C"). */
private fun reportNumber(event: SecurityEvent): String =
    event.id.filter { it.isLetterOrDigit() }.takeLast(6).uppercase()

private fun duration(millis: Long): String {
    val seconds = (millis / 1000).coerceAtLeast(0)
    return "${seconds / 60}m ${seconds % 60}s"
}
