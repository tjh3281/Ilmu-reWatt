package com.rewatt.app.safety

import android.content.Context
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.util.Log
import com.rewatt.app.perception.CameraCaptureController
import com.rewatt.app.perception.LivePreviewHub

/**
 * Torch for alarm strobes that may fire while no CCTV session holds the camera (e.g. a fire).
 * When the camera service has a camera with a torch bound (the back one), the torch must go through
 * CameraX ([CameraCaptureController.setAlarmTorch], which still respects the occupancy-photo torch
 * suppression); with no camera open, the back torch is driven directly with the flashlight API.
 * When the live view is on the FRONT camera (no torch, and Android refuses the back torch while any
 * camera is open), the live view is moved to the back camera for the alarm and moved back afterwards
 * ([release]).
 */
class TorchRouter(context: Context, private val previewHub: LivePreviewHub) {
    private val cameraManager = context.applicationContext.getSystemService(CameraManager::class.java)
    private val backTorchId: String? by lazy {
        runCatching {
            cameraManager.cameraIdList.firstOrNull { id ->
                val c = cameraManager.getCameraCharacteristics(id)
                c.get(CameraCharacteristics.FLASH_INFO_AVAILABLE) == true &&
                    c.get(CameraCharacteristics.LENS_FACING) == CameraCharacteristics.LENS_FACING_BACK
            }
        }.getOrNull()
    }

    /** Registered by the camera service while it owns a [CameraCaptureController]. */
    @Volatile
    var controller: CameraCaptureController? = null

    /** The back torch was lit with the flashlight API (so it is switched off the same way). */
    @Volatile
    private var directLit = false

    fun set(on: Boolean) {
        val bound = controller?.takeIf { it.isCameraBound }
        if (bound != null && bound.hasTorchUnit) {
            bound.setAlarmTorch(on)
            if (directLit) setDirect(false)
            return
        }
        if (bound != null) {
            // The live view is on the front camera: switch it to the back one (takes about a second);
            // the next strobe steps then reach the back torch through CameraX.
            bound.setAlarmTorch(false)
            if (on) previewHub.holdBackCameraForAlarm(true)
            return
        }
        setDirect(on)
    }

    /** The alarm is over: torch off, and the live view goes back to the camera the user chose. */
    fun release() {
        set(false)
        previewHub.holdBackCameraForAlarm(false)
    }

    private fun setDirect(on: Boolean) {
        val id = backTorchId ?: return
        runCatching { cameraManager.setTorchMode(id, on) }
            .onSuccess { directLit = on }
            .onFailure { Log.w(TAG, "Torch unavailable: ${it.message}") }
    }

    companion object {
        private const val TAG = "TorchRouter"
    }
}
