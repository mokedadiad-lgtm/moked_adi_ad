-- אחרי שתי ההגהות השאלה נעצרת אצל מנהלת המערכת, ולא עוברת אוטומטית לעריכה לשונית.
-- בהגשה חוזרת של המשיב מנקים ביקורות קודמות כדי שהלובי יוכל להגיה שוב.

CREATE OR REPLACE FUNCTION complete_proofreader_review(
  p_question_id UUID,
  p_answer_id UUID,
  p_outcome TEXT,
  p_note TEXT DEFAULT NULL,
  p_response_text TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_cfg system_dual_proofreaders%ROWTYPE;
  v_review_count INT;
  v_moved BOOLEAN := false;
  v_notes TEXT;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated';
  END IF;

  IF p_outcome NOT IN ('approved', 'noted') THEN
    RAISE EXCEPTION 'invalid outcome';
  END IF;

  IF p_outcome = 'noted' AND (p_note IS NULL OR btrim(p_note) = '') THEN
    RAISE EXCEPTION 'note required';
  END IF;

  SELECT * INTO v_cfg FROM system_dual_proofreaders WHERE id = 1;
  IF v_cfg.proofreader_a_id IS NULL OR v_cfg.proofreader_b_id IS NULL THEN
    RAISE EXCEPTION 'dual proofreaders not configured';
  END IF;

  IF v_uid <> v_cfg.proofreader_a_id AND v_uid <> v_cfg.proofreader_b_id THEN
    RAISE EXCEPTION 'not a dual proofreader';
  END IF;

  IF p_response_text IS NOT NULL THEN
    IF p_answer_id IS NOT NULL THEN
      UPDATE question_answers
      SET response_text = p_response_text, updated_at = now()
      WHERE id = p_answer_id AND question_id = p_question_id AND stage = 'in_proofreading_lobby';
    END IF;
    UPDATE questions
    SET response_text = p_response_text, updated_at = now()
    WHERE id = p_question_id AND stage = 'in_proofreading_lobby';
  END IF;

  INSERT INTO question_proofreader_reviews (question_id, answer_id, proofreader_id, outcome, note)
  VALUES (p_question_id, p_answer_id, v_uid, p_outcome, NULLIF(btrim(COALESCE(p_note, '')), ''))
  ON CONFLICT (question_id, proofreader_id) DO UPDATE
  SET outcome = EXCLUDED.outcome,
      note = EXCLUDED.note,
      answer_id = COALESCE(EXCLUDED.answer_id, question_proofreader_reviews.answer_id),
      completed_at = now();

  SELECT COUNT(*) INTO v_review_count
  FROM question_proofreader_reviews
  WHERE question_id = p_question_id
    AND proofreader_id IN (v_cfg.proofreader_a_id, v_cfg.proofreader_b_id);

  IF v_review_count >= 2 THEN
    SELECT string_agg(
      COALESCE(p.full_name_he, 'מגיהה') || ': ' || COALESCE(r.note, CASE WHEN r.outcome = 'approved' THEN 'אושר' ELSE 'הערה' END),
      E'\n'
      ORDER BY r.completed_at
    )
    INTO v_notes
    FROM question_proofreader_reviews r
    LEFT JOIN profiles p ON p.id = r.proofreader_id
    WHERE r.question_id = p_question_id
      AND r.proofreader_id IN (v_cfg.proofreader_a_id, v_cfg.proofreader_b_id);

    IF p_answer_id IS NOT NULL THEN
      UPDATE question_answers
      SET stage = 'pending_manager',
          proofreader_note = v_notes,
          updated_at = now()
      WHERE id = p_answer_id AND question_id = p_question_id;
    END IF;

    UPDATE questions
    SET stage = 'pending_manager',
        proofreader_note = v_notes,
        updated_at = now()
    WHERE id = p_question_id;

    v_moved := true;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'moved_to_manager', v_moved,
    'moved_to_linguistic', false,
    'review_count', v_review_count
  );
END;
$$;

CREATE OR REPLACE FUNCTION submit_respondent_response(
  p_proofreader_type_id uuid,
  p_question_id uuid,
  p_response_text text,
  p_answer_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_staff boolean;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'לא מאומת');
  END IF;

  v_staff := COALESCE((SELECT (my_profile()).is_admin), false)
    OR COALESCE((SELECT (my_profile()).is_technical_lead), false);

  IF p_answer_id IS NOT NULL THEN
    UPDATE question_answers
    SET
      response_text = p_response_text,
      stage = 'in_proofreading_lobby',
      proofreader_type_id = p_proofreader_type_id,
      proofreader_note = NULL,
      updated_at = now()
    WHERE id = p_answer_id
      AND question_id = p_question_id
      AND stage = 'with_respondent'
      AND (
        assigned_respondent_id = v_uid
        OR v_staff
      );
    IF FOUND THEN
      UPDATE questions
      SET
        stage = 'in_proofreading_lobby',
        proofreader_type_id = p_proofreader_type_id,
        proofreader_note = NULL,
        updated_at = now()
      WHERE id = p_question_id
        AND (
          assigned_respondent_id = v_uid
          OR v_staff
        );
      DELETE FROM question_proofreader_reviews WHERE question_id = p_question_id;
      RETURN jsonb_build_object('ok', true);
    END IF;
    RETURN jsonb_build_object('ok', false, 'error', 'לא נמצא או שאין הרשאה');
  END IF;

  UPDATE question_answers
  SET
    response_text = p_response_text,
    stage = 'in_proofreading_lobby',
    proofreader_type_id = p_proofreader_type_id,
    proofreader_note = NULL,
    updated_at = now()
  WHERE question_id = p_question_id
    AND stage = 'with_respondent'
    AND (
      assigned_respondent_id = v_uid
      OR (
        v_staff
        AND (
          SELECT COUNT(*)::int
          FROM question_answers qa
          WHERE qa.question_id = p_question_id
            AND qa.stage = 'with_respondent'
        ) = 1
      )
    );

  IF FOUND THEN
    UPDATE questions
    SET
      stage = 'in_proofreading_lobby',
      proofreader_type_id = p_proofreader_type_id,
      proofreader_note = NULL,
      updated_at = now()
    WHERE id = p_question_id
      AND (
        assigned_respondent_id = v_uid
        OR v_staff
      );
    DELETE FROM question_proofreader_reviews WHERE question_id = p_question_id;
    RETURN jsonb_build_object('ok', true);
  END IF;

  UPDATE questions
  SET
    response_text = p_response_text,
    stage = 'in_proofreading_lobby',
    proofreader_type_id = p_proofreader_type_id,
    proofreader_note = NULL,
    updated_at = now()
  WHERE id = p_question_id
    AND stage = 'with_respondent'
    AND (
      assigned_respondent_id = v_uid
      OR v_staff
    );

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'לא נמצא או שאין הרשאה');
  END IF;

  DELETE FROM question_proofreader_reviews WHERE question_id = p_question_id;
  RETURN jsonb_build_object('ok', true);
END;
$$;
