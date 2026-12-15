import os
import sys
import unittest
from unittest.mock import MagicMock, patch

from services.scheduler import runner as runner_module
from services.scheduler.models import Schedule, TriggerType
from services.scheduler.runner import (
    SCHEDULER_EXECUTION_DELEGATED,
    SCHEDULER_EXECUTION_EMBEDDED,
    SchedulerRunner,
    resolve_scheduler_execution_mode,
)


class TestSchedulerR92(unittest.TestCase):
    def setUp(self):
        self.store_patcher = patch("services.scheduler.runner.get_schedule_store")
        self.mock_get_store = self.store_patcher.start()
        self.mock_store = MagicMock()
        self.mock_get_store.return_value = self.mock_store

        self.history_patcher = patch("services.scheduler.runner.get_run_history")
        self.mock_get_history = self.history_patcher.start()
        self.mock_history = MagicMock()
        self.mock_history.is_processed.return_value = False
        self.mock_get_history.return_value = self.mock_history

    def tearDown(self):
        self.store_patcher.stop()
        self.history_patcher.stop()

    def test_resolve_execution_mode_auto_public_split(self):
        with patch.dict(
            os.environ,
            {
                "OPENCLAW_DEPLOYMENT_PROFILE": "public",
                "OPENCLAW_CONTROL_PLANE_MODE": "split",
            },
            clear=True,
        ):
            mode = resolve_scheduler_execution_mode({"execution_mode": "auto"})
            self.assertEqual(mode, SCHEDULER_EXECUTION_DELEGATED)

    def test_resolve_execution_mode_explicit_embedded(self):
        mode = resolve_scheduler_execution_mode({"execution_mode": "embedded"})
        self.assertEqual(mode, SCHEDULER_EXECUTION_EMBEDDED)

    def test_start_is_noop_when_execution_delegated(self):
        with patch(
            "services.scheduler.runner.get_scheduler_config",
            return_value={"execution_mode": "delegated"},
        ):
            runner = SchedulerRunner(submit_fn=None, tick_interval=30.0)
            runner.start()
            self.assertFalse(runner._running)
            self.assertIsNone(runner._thread)

    def test_interval_cursor_advances_single_interval_step(self):
        schedule = Schedule(
            schedule_id="sched_r92_interval",
            name="R92 interval",
            template_id="tmpl",
            trigger_type=TriggerType.INTERVAL,
            interval_sec=86400,
            last_tick_ts=0.0,
        )

        with patch(
            "services.scheduler.runner.get_scheduler_config",
            return_value={"execution_mode": "embedded"},
        ):
            runner = SchedulerRunner(submit_fn=None, tick_interval=30.0)
            runner._execute_schedule(schedule, tick_ts=200000.0)

        # R92 invariant: one-step interval cursor progression (anti long-jump drift).
        self.assertEqual(schedule.last_tick_ts, 86400.0)

    def test_due_compute_error_threshold_disables_schedule(self):
        schedule = Schedule(
            schedule_id="sched_r92_cron",
            name="R92 cron",
            template_id="tmpl",
            trigger_type=TriggerType.CRON,
            cron_expr="5 * * * *",
        )
        self.mock_store.list_all.return_value = [schedule]

        with (
            patch(
                "services.scheduler.runner.get_scheduler_config",
                return_value={
                    "execution_mode": "embedded",
                    "max_runs_per_tick": 5,
                    "compute_error_disable_threshold": 2,
                },
            ),
            patch(
                "services.scheduler.runner.is_cron_due",
                side_effect=ValueError("boom"),
            ),
        ):
            runner = SchedulerRunner(submit_fn=None, tick_interval=30.0)
            runner._execute_schedule = MagicMock()
            runner._tick()
            self.assertTrue(schedule.enabled)
            self.assertEqual(schedule.compute_error_count, 1)

            runner._tick()
            self.assertFalse(schedule.enabled)
            self.assertEqual(schedule.compute_error_count, 2)
            self.assertIn("boom", schedule.last_compute_error)
            runner._execute_schedule.assert_not_called()

    def test_tick_due_recompute_does_not_advance_cursor_before_execute(self):
        schedule = Schedule(
            schedule_id="sched_r92_due",
            name="R92 due separation",
            template_id="tmpl",
            trigger_type=TriggerType.INTERVAL,
            interval_sec=60,
            last_tick_ts=1000.0,
        )
        self.mock_store.list_all.return_value = [schedule]

        with (
            patch(
                "services.scheduler.runner.get_scheduler_config",
                return_value={
                    "execution_mode": "embedded",
                    "max_runs_per_tick": 5,
                    "compute_error_disable_threshold": 3,
                },
            ),
            patch("services.scheduler.runner.is_interval_due", return_value=True),
        ):
            runner = SchedulerRunner(submit_fn=None, tick_interval=30.0)
            seen_cursor = []
            runner._execute_schedule = MagicMock(
                side_effect=lambda s, _ts: seen_cursor.append(s.last_tick_ts)
            )
            runner._tick()

        self.assertEqual(seen_cursor, [1000.0])


class TestSchedulerPostureFailClosed(unittest.TestCase):
    """A public deployment never runs in-process because resolution failed."""

    GETTER = "services.effective_security_posture.get_effective_security_posture"
    CONTROL_PLANE = "services.control_plane.resolve_control_plane_mode"
    AUTO = {"execution_mode": "auto"}
    SCHEDULER_LOGGER = "ComfyUI-OpenClaw.services.scheduler"

    def setUp(self):
        # The once-per-process log memory must not leak between cases. getattr keeps the
        # reset valid against a runner that does not have the memory yet.
        getattr(runner_module, "_LOGGED_POSTURE_FAILURES", set()).clear()

    def _resolve_with_failure(self, kind, env, *, posture=None):
        """Resolve the mode while one named failure point raises."""
        with patch.dict(os.environ, env, clear=True):
            if kind == "import":
                with patch.dict(sys.modules, {"services.control_plane": None}):
                    return resolve_scheduler_execution_mode(self.AUTO)
            if kind == "getter":
                with patch(self.GETTER, side_effect=RuntimeError("detail-xyz")):
                    return resolve_scheduler_execution_mode(self.AUTO)
            with (
                patch(self.GETTER, return_value=posture),
                patch(self.CONTROL_PLANE, side_effect=ValueError("detail-xyz")),
            ):
                return resolve_scheduler_execution_mode(self.AUTO)

    def test_each_failure_point_under_public_delegates(self):
        for kind in ("import", "getter", "control_plane"):
            with self.subTest(kind=kind):
                mode = self._resolve_with_failure(
                    kind, {"OPENCLAW_DEPLOYMENT_PROFILE": "public"}
                )
                self.assertEqual(mode, SCHEDULER_EXECUTION_DELEGATED)

    def test_environment_profile_is_normalised_before_the_public_check(self):
        mode = self._resolve_with_failure(
            "getter", {"OPENCLAW_DEPLOYMENT_PROFILE": "  Public "}
        )
        self.assertEqual(mode, SCHEDULER_EXECUTION_DELEGATED)

    def test_failure_ignores_the_embedded_control_plane_override_under_public(self):
        # Fail-closed: when resolution fails the override cannot be trusted. The operator's
        # escape hatch is the explicit `execution_mode: embedded`, checked first.
        env = {
            "OPENCLAW_DEPLOYMENT_PROFILE": "public",
            "OPENCLAW_CONTROL_PLANE_MODE": "embedded",
        }
        self.assertEqual(
            self._resolve_with_failure("getter", env), SCHEDULER_EXECUTION_DELEGATED
        )
        self.assertEqual(
            resolve_scheduler_execution_mode({"execution_mode": "embedded"}),
            SCHEDULER_EXECUTION_EMBEDDED,
        )

    def test_profile_from_the_posture_wins_over_the_environment(self):
        posture = MagicMock(deployment_profile="public")
        mode = self._resolve_with_failure(
            "control_plane", {"OPENCLAW_DEPLOYMENT_PROFILE": "local"}, posture=posture
        )
        self.assertEqual(mode, SCHEDULER_EXECUTION_DELEGATED)

    def test_failure_under_local_and_unknown_profiles_stays_embedded(self):
        for profile in (None, "local", "private", "banana", ""):
            env = {} if profile is None else {"OPENCLAW_DEPLOYMENT_PROFILE": profile}
            for kind in ("import", "getter"):
                with self.subTest(profile=profile, kind=kind):
                    self.assertEqual(
                        self._resolve_with_failure(kind, env),
                        SCHEDULER_EXECUTION_EMBEDDED,
                    )

    def test_non_public_posture_never_reaches_the_control_plane(self):
        posture = MagicMock(deployment_profile="local")
        with (
            patch.dict(os.environ, {}, clear=True),
            patch(self.GETTER, return_value=posture),
            patch(self.CONTROL_PLANE, side_effect=ValueError("never called")) as cp,
        ):
            mode = resolve_scheduler_execution_mode(self.AUTO)
        self.assertEqual(mode, SCHEDULER_EXECUTION_EMBEDDED)
        cp.assert_not_called()

    def test_explicit_modes_never_consult_the_posture(self):
        for explicit in (SCHEDULER_EXECUTION_EMBEDDED, SCHEDULER_EXECUTION_DELEGATED):
            with self.subTest(explicit=explicit):
                config = {"execution_mode": explicit}
                with patch(self.GETTER, side_effect=RuntimeError("x")) as getter:
                    mode = resolve_scheduler_execution_mode(config)
                self.assertEqual(mode, explicit)
                getter.assert_not_called()

    def test_healthy_resolution_is_unchanged_and_logs_nothing(self):
        cases = (
            ({"OPENCLAW_DEPLOYMENT_PROFILE": "public"}, SCHEDULER_EXECUTION_DELEGATED),
            (
                {
                    "OPENCLAW_DEPLOYMENT_PROFILE": "public",
                    "OPENCLAW_CONTROL_PLANE_MODE": "embedded",
                },
                SCHEDULER_EXECUTION_EMBEDDED,
            ),
            ({"OPENCLAW_DEPLOYMENT_PROFILE": "local"}, SCHEDULER_EXECUTION_EMBEDDED),
        )
        for env, expected in cases:
            with self.subTest(env=env):
                with (
                    patch.dict(os.environ, env, clear=True),
                    patch(self.GETTER, return_value=None),
                    self.assertNoLogs(self.SCHEDULER_LOGGER, level="WARNING"),
                ):
                    mode = resolve_scheduler_execution_mode(self.AUTO)
                    self.assertEqual(mode, expected)

    def test_each_code_is_logged_once_per_process_without_detail(self):
        with self.assertLogs(self.SCHEDULER_LOGGER, level="WARNING") as captured:
            for _ in range(3):
                self._resolve_with_failure(
                    "getter", {"OPENCLAW_DEPLOYMENT_PROFILE": "public"}
                )
            for _ in range(3):
                self._resolve_with_failure(
                    "getter", {"OPENCLAW_DEPLOYMENT_PROFILE": "local"}
                )
        messages = [record.getMessage() for record in captured.records]
        self.assertEqual(len(messages), 2)
        self.assertIn("scheduler_posture_unresolved_delegated", messages[0])
        self.assertIn("scheduler_posture_unresolved_embedded", messages[1])
        for message in messages:
            self.assertNotIn("detail-xyz", message)
            self.assertNotIn("public", message.replace("scheduler_posture", ""))


if __name__ == "__main__":
    unittest.main()
