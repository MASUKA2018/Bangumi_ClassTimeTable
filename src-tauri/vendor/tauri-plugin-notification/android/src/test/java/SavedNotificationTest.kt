// Copyright 2019-2023 Tauri Programme within The Commons Conservancy
// SPDX-License-Identifier: Apache-2.0
// SPDX-License-Identifier: MIT

package app.tauri.notification

import com.fasterxml.jackson.annotation.JsonAutoDetect
import com.fasterxml.jackson.annotation.PropertyAccessor
import com.fasterxml.jackson.databind.DeserializationFeature
import com.fasterxml.jackson.databind.ObjectMapper
import com.fasterxml.jackson.databind.node.ObjectNode
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class SavedNotificationTest {
  /** As in app.tauri.plugin.PluginManager. */
  private val plugin = ObjectMapper()
    .disable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES)
    .enable(DeserializationFeature.FAIL_ON_NULL_FOR_PRIMITIVES)
    .setVisibility(PropertyAccessor.FIELD, JsonAutoDetect.Visibility.ANY)

  @Test
  fun receiversReadWhatThePluginSaved() {
    val sent = """{"id":7,"title":"a","body":"b","largeBody":"c","channelId":"d","autoCancel":true,
      "schedule":{"at":{"date":"2026-12-21T12:30:00.000Z","repeating":false,"allowWhileIdle":true}},
      "extra":{"showId":5,"expiresAt":1797783652857}}"""
    val saved = plugin.valueToTree<ObjectNode>(plugin.readValue(sent, Notification::class.java)).toString()

    val read = savedNotificationMapper().readValue(saved, Notification::class.java)

    assertEquals(7, read.id)
    assertEquals("c", read.largeBody)
    assertTrue(read.isAutoCancel)
    assertEquals(1797783652857L, (read.extra?.get("expiresAt") as Number).toLong())
    val schedule = read.schedule as NotificationSchedule.At
    assertEquals(1797856200000L, schedule.date.time)
    assertTrue(schedule.allowWhileIdle)
  }
}
